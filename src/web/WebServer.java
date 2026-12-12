package web;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import exception.RecordNotFoundException;
import filehandling.DataLoader;
import model.branch.Branch;
import model.parcel.*;
import model.payment.Payment;
import model.user.*;
import service.branch.*;
import service.delivery.*;
import service.parcel.*;
import service.payment.PaymentService;
import service.report.ReportManager;
import service.user.*;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * Web layer: exposes the existing OOP services (ParcelService, DeliveryService,
 * PaymentService, ReportManager, etc.) as a REST API and serves static files from web/.
 * Business logic stays in the service layer; this class only translates HTTP <-> service calls.
 */
public class WebServer {
    private static class Session {
        final String role, userId;
        Session(String role, String userId) {
            this.role = role;
            this.userId = userId;
        }
    }

    private final Map<String, Session> sessions = new HashMap<>();
    private final UserManager userManager = new UserManager();
    private final ParcelManager parcelManager = new ParcelManager();
    private final BranchManager branchManager = new BranchManager();
    private final TrackingService trackingService = new TrackingService(parcelManager);
    private final DeliveryManager deliveryManager = new DeliveryManager(parcelManager);
    private final PaymentService paymentService = new PaymentService(parcelManager);
    private final UserService userService = new UserService(userManager);
    private final ParcelService parcelService = new ParcelService(parcelManager, branchManager, userManager);
    private final BranchService branchService = new BranchService(branchManager);
    private final DeliveryService deliveryService = new DeliveryService(
            deliveryManager, trackingService, parcelManager, userManager, paymentService, branchManager);
    private final ReportManager reportManager = new ReportManager(parcelManager, paymentService, userManager);
    private final DataLoader dataLoader = new DataLoader();
    private final Admin admin = new Admin("ADMIN-001", "System Administrator", "admin", "admin123");
    private final Path webRoot = Paths.get("web").toAbsolutePath().normalize();

    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0]) : 8080;
        new WebServer().start(port);
    }

    private void start(int port) throws Exception {
        dataLoader.loadAll(userManager, branchManager, parcelManager, paymentService);
        seedIfEmpty();
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.createContext("/api/", this::api);
        server.createContext("/", this::serveStatic);
        server.start();
        System.out.println("Courier web app running -> http://localhost:" + port);
        System.out.println("Demo logins: admin/admin123 | agent/agent123 | demo/demo123");
    }

    /** First run only: ensure initial branches and demo accounts exist to try the system. */
    private void seedIfEmpty() throws Exception {
        boolean changed = false;
        if (branchManager.getBranches().isEmpty()) {
            branchService.registerBranch("Main Office", "Motijheel C/A", "Dhaka", "01700000000");
            branchService.registerBranch("Port Hub", "Agrabad C/A", "Chattogram", "01800000000");
            branchService.registerBranch("North Hub", "Zindabazar", "Sylhet", "01600000000");
            changed = true;
        }
        String defaultBranchId = branchManager.getBranches().get(0).getId();
        if (userManager.getAgents().isEmpty()) {
            userService.registerAgent("Rahim Uddin", "01711000001", "rahim@courier.test",
                    "agent", "agent123", defaultBranchId);
            changed = true;
        }
        if (userManager.getCustomers().isEmpty()) {
            userService.registerCustomer("Demo Customer", "01911000001", "demo@courier.test",
                    "demo", "demo123", "Dhanmondi, Dhaka");
            changed = true;
        }
        if (changed) {
            save();
        }
    }

    private void save() {
        dataLoader.saveAll(userManager, branchManager, parcelManager, paymentService);
    }

    // ---------------------------------------------------------------- static files
    private void serveStatic(HttpExchange ex) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) {
            ex.sendResponseHeaders(204, -1);
            return;
        }
        String rawPath = ex.getRequestURI().getPath();
        String rel = rawPath == null || rawPath.equals("/") ? "index.html" : rawPath.replaceFirst("^/+", "");
        Path target = webRoot.resolve(rel).normalize();
        if (!target.startsWith(webRoot)) {
            send(ex, 403, "text/plain; charset=utf-8", "Forbidden".getBytes(StandardCharsets.UTF_8));
            return;
        }
        if (!Files.exists(target) || Files.isDirectory(target)) {
            if (rel.contains(".")) {
                send(ex, 404, "text/plain; charset=utf-8", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            target = webRoot.resolve("index.html");
        }
        send(ex, 200, contentType(target.getFileName().toString()), Files.readAllBytes(target));
    }

    private static String contentType(String name) {
        if (name.endsWith(".css")) return "text/css; charset=utf-8";
        if (name.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".json")) return "application/json; charset=utf-8";
        return "text/html; charset=utf-8";
    }

    // ---------------------------------------------------------------- API routing
    private synchronized void api(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().add("Cache-Control", "no-store");
        int code = 200;
        String out;
        try {
            String path = ex.getRequestURI().getPath().substring(4);
            out = route(path, form(ex), ex);
        } catch (SecurityException e) {
            code = 401;
            out = J.of(J.m("error", e.getMessage()));
        } catch (NumberFormatException e) {
            code = 400;
            out = J.of(J.m("error", "Please enter valid numeric values."));
        } catch (IllegalArgumentException e) {
            code = 400;
            out = J.of(J.m("error", e.getMessage()));
        } catch (Exception e) {
            code = 400;
            out = J.of(J.m("error", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
        }
        send(ex, code, "application/json; charset=utf-8", out.getBytes(StandardCharsets.UTF_8));
    }

    private String route(String path, Map<String, String> f, HttpExchange ex) throws Exception {
        Session s = session(ex);
        switch (path) {
            case "/login":
                return login(f);
            case "/logout": {
                String token = bearerToken(ex);
                if (token != null) sessions.remove(token);
                return J.of(J.m("ok", true));
            }
            case "/register": {
                Customer c = userService.registerCustomer(
                        req(f, "name"), req(f, "phone"), req(f, "email"),
                        req(f, "username"), req(f, "password"), req(f, "address"));
                save();
                return J.of(J.m("ok", true, "id", c.getId()));
            }
            case "/branches":
                return J.of(branches(false));
            case "/quote": {
                double weight = Double.parseDouble(req(f, "weight"));
                int zone = Integer.parseInt(req(f, "zone"));
                if (!Double.isFinite(weight) || weight <= 0) {
                    throw new IllegalArgumentException("Weight must be greater than zero.");
                }
                if (zone < 1 || zone > 5) {
                    throw new IllegalArgumentException("Zone must be from 1 to 5.");
                }
                Parcel std = new StandardParcel("Q", "", "", "", "", weight, zone, "", "");
                Parcel exp = new ExpressParcel("Q", "", "", "", "", weight, zone, "", "");
                double charge = "EXPRESS".equalsIgnoreCase(f.getOrDefault("category", "STANDARD"))
                        ? exp.calculateCharge()
                        : std.calculateCharge();
                return J.of(J.m(
                        "charge", charge,
                        "standardCharge", std.calculateCharge(),
                        "expressCharge", exp.calculateCharge()));
            }
            case "/track": {
                Parcel p = parcelService.getParcelByTrackingId(req(f, "id"));
                return J.of(parcelMap(p, canViewDetails(s, p)));
            }

            // ---- signed-in identity & profile
            case "/me": {
                if (s == null) throw new SecurityException("Please log in first.");
                return J.of(profileMap(s));
            }
            case "/profile": {
                need(s, "CUSTOMER");
                Customer c = requireActiveCustomer(s.userId);
                userService.updateCustomerProfile(
                        c, req(f, "name"), req(f, "phone"), req(f, "email"), req(f, "address"));
                save();
                return J.of(profileMap(s));
            }

            // ---- customer
            case "/my/parcels":
                need(s, "CUSTOMER");
                return J.of(maps(parcelService.getCustomerParcels(s.userId), true));
            case "/parcels": {
                need(s, "CUSTOMER");
                String method = req(f, "payment").toUpperCase();
                if (!method.equals("PREPAID") && !method.equals("COD")) {
                    throw new IllegalArgumentException("Payment must be PREPAID or COD.");
                }
                ParcelCategory category = ParcelCategory.valueOf(req(f, "category").toUpperCase());
                Parcel p = parcelService.createParcel(
                        s.userId, req(f, "receiverName"), req(f, "receiverPhone"),
                        req(f, "receiverAddress"), Double.parseDouble(req(f, "weight")),
                        Integer.parseInt(req(f, "zone")), req(f, "origin"), req(f, "destination"),
                        category);
                paymentService.createPayment(p.getTrackingId(), method);
                if (method.equals("PREPAID")) {
                    paymentService.processPrepaidPayment(p.getTrackingId());
                }
                save();
                return J.of(parcelMap(p, true));
            }
            case "/cancel": {
                need(s, "CUSTOMER");
                String id = req(f, "id");
                Parcel p = parcelService.getParcelByTrackingId(id);
                if (!p.getSenderId().equals(s.userId)) {
                    throw new RecordNotFoundException("Parcel not found for your account.");
                }
                paymentService.validateCanCancel(id);
                parcelService.cancelParcel(id, s.userId);
                paymentService.cancelPayment(id);
                save();
                return J.of(J.m("ok", true));
            }
            case "/pay/prepaid": {
                need(s, "CUSTOMER");
                String id = req(f, "id");
                Parcel p = parcelService.getParcelByTrackingId(id);
                if (!p.getSenderId().equals(s.userId)) {
                    throw new RecordNotFoundException("Parcel not found for your account.");
                }
                paymentService.processPrepaidPayment(id);
                save();
                return J.of(J.m("ok", true));
            }
            case "/receipt": {
                if (s == null) throw new SecurityException("Please log in to view receipts.");
                String id = req(f, "id");
                Parcel p = parcelService.getParcelByTrackingId(id);
                if (!"ADMIN".equals(s.role) && !p.getSenderId().equals(s.userId)) {
                    throw new SecurityException("You are not authorized to view this receipt.");
                }
                Payment pay = paymentService.getPaymentByTrackingId(id);
                return J.of(receiptMap(p, pay));
            }

            // ---- agent
            case "/agent/parcels":
                need(s, "AGENT");
                return J.of(maps(deliveryService.getAssignedParcels(s.userId), true));
            case "/agent/status": {
                need(s, "AGENT");
                DeliveryAgent a = userManager.findAgentById(s.userId);
                if (a == null || !a.isActive()) {
                    throw new SecurityException("Agent account is inactive.");
                }
                String id = req(f, "id");
                ParcelStatus nextStatus = ParcelStatus.valueOf(req(f, "status").toUpperCase());
                deliveryService.updateParcelStatus(
                        id, nextStatus, a.getId(), a.getBranchId(), f.getOrDefault("comment", ""));
                save();
                return J.of(J.m("ok", true, "parcel", parcelMap(parcelService.getParcelByTrackingId(id), true)));
            }

            // ---- admin
            case "/admin/summary": {
                need(s, "ADMIN");
                return J.of(adminSummaryMap());
            }
            case "/admin/reports": {
                need(s, "ADMIN");
                return J.of(adminReportsMap());
            }
            case "/admin/parcels": {
                need(s, "ADMIN");
                return J.of(maps(parcelManager.getParcels(), true));
            }
            case "/admin/payments": {
                need(s, "ADMIN");
                List<Object> out = new ArrayList<>();
                List<Payment> payments = paymentService.getPayments();
                for (int i = payments.size() - 1; i >= 0; i--) {
                    Payment pay = payments.get(i);
                    Parcel p = parcelManager.findByTrackingId(pay.getTrackingId());
                    Person sender = p == null ? null : userManager.findById(p.getSenderId());
                    out.add(J.m(
                            "paymentId", pay.getPaymentId(),
                            "trackingId", pay.getTrackingId(),
                            "receiptNumber", pay.getReceiptNumber(),
                            "method", pay.getMethodName(),
                            "amount", pay.getAmount(),
                            "status", pay.getStatus(),
                            "paymentDate", pay.getPaymentDate(),
                            "parcelStatus", p == null ? null : p.getStatus(),
                            "customerName", sender == null ? "-" : sender.getName()));
                }
                return J.of(out);
            }
            case "/admin/customers": {
                need(s, "ADMIN");
                List<Object> out = new ArrayList<>();
                for (Customer c : userManager.getCustomers()) {
                    out.add(J.m(
                            "id", c.getId(),
                            "name", c.getName(),
                            "phone", c.getPhone(),
                            "email", c.getEmail(),
                            "username", c.getUsername(),
                            "address", c.getAddress(),
                            "active", c.isActive(),
                            "parcels", parcelService.getCustomerParcels(c.getId()).size()));
                }
                return J.of(out);
            }
            case "/admin/agents": {
                need(s, "ADMIN");
                List<Object> out = new ArrayList<>();
                for (DeliveryAgent a : userManager.getAgents()) {
                    out.add(J.m(
                            "id", a.getId(),
                            "name", a.getName(),
                            "phone", a.getPhone(),
                            "email", a.getEmail(),
                            "username", a.getUsername(),
                            "branchId", a.getBranchId(),
                            "branch", branchName(a.getBranchId()),
                            "active", a.isActive(),
                            "assigned", deliveryService.getAssignedParcels(a.getId()).size()));
                }
                return J.of(out);
            }
            case "/admin/branches":
                need(s, "ADMIN");
                return J.of(branches(true));
            case "/admin/assign": {
                need(s, "ADMIN");
                deliveryService.assignParcel(req(f, "id"), req(f, "agentId"));
                save();
                return J.of(J.m("ok", true));
            }
            case "/admin/branch": {
                need(s, "ADMIN");
                Branch b = branchService.registerBranch(
                        req(f, "name"), req(f, "address"), req(f, "city"), req(f, "phone"));
                save();
                return J.of(J.m("ok", true, "id", b.getId()));
            }
            case "/admin/branch/status": {
                need(s, "ADMIN");
                String id = req(f, "id");
                String activeStr = req(f, "active");
                if (!"true".equalsIgnoreCase(activeStr) && !"false".equalsIgnoreCase(activeStr)) {
                    throw new IllegalArgumentException("Active flag must be true or false.");
                }
                branchService.setActive(id, Boolean.parseBoolean(activeStr));
                save();
                return J.of(J.m("ok", true));
            }
            case "/admin/agent": {
                need(s, "ADMIN");
                String branchId = req(f, "branchId");
                Branch branch = branchService.getBranchById(branchId);
                if (!branch.isActive()) {
                    throw new RecordNotFoundException("Branch is inactive.");
                }
                DeliveryAgent a = userService.registerAgent(
                        req(f, "name"), req(f, "phone"), req(f, "email"),
                        req(f, "username"), req(f, "password"), branchId);
                save();
                return J.of(J.m("ok", true, "id", a.getId()));
            }
            case "/admin/agent/remove": {
                need(s, "ADMIN");
                userService.removeAgent(req(f, "id"));
                save();
                return J.of(J.m("ok", true));
            }
            default:
                throw new IllegalArgumentException("Unknown endpoint: " + path);
        }
    }

    private String login(Map<String, String> f) throws Exception {
        String role = req(f, "role").toUpperCase();
        String u = req(f, "username");
        String p = req(f, "password");
        Session session;
        if (role.equals("ADMIN")) {
            if (!userService.loginAdmin(admin, u, p)) {
                throw new SecurityException("Invalid administrator credentials.");
            }
            session = new Session("ADMIN", admin.getId());
        } else if (role.equals("AGENT")) {
            DeliveryAgent a = userService.loginAgent(u, p);
            session = new Session("AGENT", a.getId());
        } else if (role.equals("CUSTOMER")) {
            Customer c = userService.loginCustomer(u, p);
            session = new Session("CUSTOMER", c.getId());
        } else {
            throw new IllegalArgumentException("Invalid role.");
        }
        String token = UUID.randomUUID().toString();
        sessions.put(token, session);
        Map<String, Object> res = profileMap(session);
        res.put("token", token);
        return J.of(res);
    }

    private Customer requireActiveCustomer(String userId) throws RecordNotFoundException {
        Person person = userManager.findById(userId);
        if (!(person instanceof Customer) || !person.isActive()) {
            throw new RecordNotFoundException("Active customer account not found.");
        }
        return (Customer) person;
    }

    private boolean canViewDetails(Session s, Parcel p) {
        if (s == null) return false;
        if ("ADMIN".equals(s.role)) return true;
        if ("CUSTOMER".equals(s.role)) return p.getSenderId().equals(s.userId);
        if ("AGENT".equals(s.role)) return p.getAgentId().equalsIgnoreCase(s.userId);
        return false;
    }

    // ---------------------------------------------------------------- mapping (model -> JSON-friendly maps)
    private Map<String, Object> profileMap(Session s) throws RecordNotFoundException {
        if ("ADMIN".equals(s.role)) {
            return J.m("role", "ADMIN", "id", admin.getId(), "name", admin.getName(),
                    "username", admin.getUsername());
        }
        if ("AGENT".equals(s.role)) {
            DeliveryAgent a = userManager.findAgentById(s.userId);
            if (a == null) throw new RecordNotFoundException("Agent not found.");
            return J.m("role", "AGENT", "id", a.getId(), "name", a.getName(),
                    "phone", a.getPhone(), "email", a.getEmail(), "username", a.getUsername(),
                    "branchId", a.getBranchId(), "branchName", branchName(a.getBranchId()),
                    "active", a.isActive());
        }
        Customer c = requireActiveCustomer(s.userId);
        return J.m("role", "CUSTOMER", "id", c.getId(), "name", c.getName(),
                "phone", c.getPhone(), "email", c.getEmail(), "username", c.getUsername(),
                "address", c.getAddress(), "active", c.isActive());
    }

    private List<Object> maps(List<Parcel> list, boolean includePrivate) {
        List<Object> out = new ArrayList<>();
        for (int i = list.size() - 1; i >= 0; i--) {
            out.add(parcelMap(list.get(i), includePrivate));
        }
        return out;
    }

    private Map<String, Object> parcelMap(Parcel p, boolean includePrivate) {
        DeliveryAgent agent = p.getAgentId().isEmpty() ? null : userManager.findAgentById(p.getAgentId());
        List<Object> history = new ArrayList<>();
        for (TrackingRecord r : p.getTrackingHistory()) {
            history.add(J.m(
                    "oldStatus", r.getOldStatus(),
                    "status", r.getNewStatus(),
                    "time", r.getDateTime(),
                    "branch", branchName(r.getBranchId()),
                    "comment", r.getComment()));
        }
        Map<String, Object> m = J.m(
                "id", p.getTrackingId(),
                "category", p.getCategory(),
                "status", p.getStatus(),
                "weight", p.getWeight(),
                "zone", p.getZone(),
                "charge", p.calculateCharge(),
                "origin", branchName(p.getOriginBranchId()),
                "destination", branchName(p.getDestinationBranchId()),
                "current", branchName(p.getCurrentBranchId()),
                "agent", agent == null ? null : agent.getName(),
                "created", p.getCreatedDate(),
                "history", history,
                "restricted", !includePrivate);
        if (includePrivate) {
            Person sender = userManager.findById(p.getSenderId());
            Payment pay = null;
            try {
                pay = paymentService.getPaymentByTrackingId(p.getTrackingId());
            } catch (Exception ignored) { }
            m.put("senderId", p.getSenderId());
            m.put("senderName", sender == null ? "-" : sender.getName());
            m.put("receiverName", p.getReceiverName());
            m.put("receiverPhone", p.getReceiverPhone());
            m.put("receiverAddress", p.getReceiverAddress());
            m.put("agentId", p.getAgentId());
            m.put("payMethod", pay == null ? null : pay.getMethodName());
            m.put("payStatus", pay == null ? null : pay.getStatus());
            m.put("receipt", pay == null ? null : pay.getReceiptNumber());
            m.put("paymentDate", pay == null ? null : pay.getPaymentDate());
        }
        return m;
    }

    private Map<String, Object> receiptMap(Parcel p, Payment pay) {
        Person sender = userManager.findById(p.getSenderId());
        return J.m(
                "receiptNumber", pay.getReceiptNumber(),
                "paymentId", pay.getPaymentId(),
                "trackingId", p.getTrackingId(),
                "method", pay.getMethodName(),
                "amount", pay.getAmount(),
                "status", pay.getStatus(),
                "paymentDate", pay.getPaymentDate(),
                "parcelStatus", p.getStatus(),
                "category", p.getCategory(),
                "weight", p.getWeight(),
                "zone", p.getZone(),
                "origin", branchName(p.getOriginBranchId()),
                "destination", branchName(p.getDestinationBranchId()),
                "senderName", sender == null ? "-" : sender.getName(),
                "receiverName", p.getReceiverName(),
                "receiverPhone", p.getReceiverPhone(),
                "receiverAddress", p.getReceiverAddress());
    }

    private Map<String, Object> adminSummaryMap() {
        int activeBranches = 0;
        for (Branch b : branchManager.getBranches()) if (b.isActive()) activeBranches++;
        int activeAgents = 0;
        for (DeliveryAgent a : userManager.getAgents()) if (a.isActive()) activeAgents++;
        return J.m(
                "total", reportManager.getTotalParcelCount(),
                "delivered", reportManager.getDeliveredParcelCount(),
                "pending", reportManager.getPendingParcelCount(),
                "cancelled", reportManager.getCancelledParcelCount(),
                "returned", parcelManager.countByStatus(ParcelStatus.RETURNED),
                "revenue", reportManager.getTotalRevenue(),
                "prepaidRevenue", reportManager.getRevenueByMethod("PREPAID"),
                "codRevenue", reportManager.getRevenueByMethod("CASH_ON_DELIVERY"),
                "activeBranches", activeBranches,
                "totalBranches", branchManager.getBranches().size(),
                "activeAgents", activeAgents,
                "totalAgents", userManager.getAgents().size(),
                "totalCustomers", userManager.getCustomers().size());
    }

    private Map<String, Object> adminReportsMap() {
        Map<String, Object> byStatus = new LinkedHashMap<>();
        for (ParcelStatus st : ParcelStatus.values()) {
            byStatus.put(st.name(), parcelManager.countByStatus(st));
        }
        Map<String, Object> byZone = new LinkedHashMap<>();
        for (int z = 1; z <= 5; z++) {
            byZone.put(String.valueOf(z), reportManager.getParcelCountByZone(z));
        }
        List<Object> agentPerf = new ArrayList<>();
        for (DeliveryAgent agent : userManager.getAgents()) {
            List<Parcel> assigned = parcelManager.getAgentParcels(agent.getId());
            int delivered = 0, cancelled = 0, returned = 0;
            for (Parcel parcel : parcelManager.getParcels()) {
                for (TrackingRecord record : parcel.getTrackingHistory()) {
                    if (!agent.getId().equalsIgnoreCase(record.getAgentId())) continue;
                    if (record.getNewStatus() == ParcelStatus.DELIVERED) delivered++;
                    else if (record.getNewStatus() == ParcelStatus.CANCELLED) cancelled++;
                    else if (record.getNewStatus() == ParcelStatus.RETURNED) returned++;
                }
            }
            agentPerf.add(J.m(
                    "id", agent.getId(),
                    "name", agent.getName(),
                    "branch", branchName(agent.getBranchId()),
                    "active", agent.isActive(),
                    "assigned", assigned.size(),
                    "delivered", delivered,
                    "cancelled", cancelled,
                    "returned", returned));
        }
        return J.m(
                "summary", adminSummaryMap(),
                "byCategory", J.m(
                        "STANDARD", reportManager.getParcelCountByCategory(ParcelCategory.STANDARD),
                        "EXPRESS", reportManager.getParcelCountByCategory(ParcelCategory.EXPRESS)),
                "byZone", byZone,
                "byStatus", byStatus,
                "agentPerformance", agentPerf);
    }

    private List<Object> branches(boolean all) {
        List<Object> out = new ArrayList<>();
        for (Branch b : branchManager.getBranches()) {
            if (all || b.isActive()) {
                out.add(J.m(
                        "id", b.getId(),
                        "name", b.getName(),
                        "city", b.getCity(),
                        "address", b.getAddress(),
                        "phone", b.getPhone(),
                        "active", b.isActive()));
            }
        }
        return out;
    }

    private String branchName(String id) {
        Branch b = (id == null || id.isEmpty()) ? null : branchManager.findById(id);
        return b == null ? "-" : b.getName() + " (" + b.getCity() + ")";
    }

    // ---------------------------------------------------------------- http helpers
    private String bearerToken(HttpExchange ex) {
        String h = ex.getRequestHeaders().getFirst("Authorization");
        if (h == null) return null;
        String t = h.replace("Bearer ", "").trim();
        return t.isEmpty() ? null : t;
    }

    private Session session(HttpExchange ex) {
        String t = bearerToken(ex);
        return t == null ? null : sessions.get(t);
    }

    private static void need(Session s, String role) {
        if (s == null || !s.role.equals(role)) {
            throw new SecurityException("Please log in as " + role.toLowerCase() + ".");
        }
    }

    private static String req(Map<String, String> f, String key) {
        String v = f.get(key);
        if (v == null || v.trim().isEmpty()) {
            throw new IllegalArgumentException("Missing field: " + key);
        }
        return v.trim();
    }

    private static Map<String, String> form(HttpExchange ex) throws IOException {
        Map<String, String> m = new HashMap<>();
        String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        for (String src : new String[]{ex.getRequestURI().getRawQuery(), body}) {
            if (src == null || src.isEmpty()) continue;
            for (String kv : src.split("&")) {
                if (kv.isEmpty()) continue;
                String[] p = kv.split("=", 2);
                String k = URLDecoder.decode(p[0], StandardCharsets.UTF_8);
                String v = p.length == 2 ? URLDecoder.decode(p[1], StandardCharsets.UTF_8) : "";
                m.put(k, v);
            }
        }
        return m;
    }

    private static void send(HttpExchange ex, int code, String type, byte[] b) throws IOException {
        ex.getResponseHeaders().add("Content-Type", type);
        ex.sendResponseHeaders(code, b.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(b);
        }
    }

    /** Tiny JSON writer so the project needs no external library. */
    static class J {
        static Map<String, Object> m(Object... kv) {
            Map<String, Object> m = new LinkedHashMap<>();
            for (int i = 0; i < kv.length; i += 2) {
                m.put((String) kv[i], kv[i + 1]);
            }
            return m;
        }

        static String of(Object o) {
            if (o == null) return "null";
            if (o instanceof Double) return String.format(Locale.ROOT, "%.2f", (Double) o);
            if (o instanceof Number || o instanceof Boolean) return o.toString();
            if (o instanceof Map) {
                StringJoiner j = new StringJoiner(",", "{", "}");
                for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) {
                    j.add(q(String.valueOf(e.getKey())) + ":" + of(e.getValue()));
                }
                return j.toString();
            }
            if (o instanceof Collection) {
                StringJoiner j = new StringJoiner(",", "[", "]");
                for (Object x : (Collection<?>) o) {
                    j.add(of(x));
                }
                return j.toString();
            }
            return q(o.toString());
        }

        static String q(String s) {
            StringBuilder b = new StringBuilder("\"");
            for (char c : s.toCharArray()) {
                if (c == '"') b.append("\\\"");
                else if (c == '\\') b.append("\\\\");
                else if (c == '\b') b.append("\\b");
                else if (c == '\f') b.append("\\f");
                else if (c == '\n') b.append("\\n");
                else if (c == '\r') b.append("\\r");
                else if (c == '\t') b.append("\\t");
                else if (c < 0x20) b.append(' ');
                else b.append(c);
            }
            return b.append('"').toString();
        }
    }
}
