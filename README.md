# oop3 – SwiftCourier

Courier & parcel tracking system (Java OOP project + web UI).

## Run locally with the Java backend

```
./run-web.sh        # or run-web.bat on Windows
```

Opens http://localhost:8080 (demo logins: admin/admin123, agent/agent123, demo/demo123).

## Deploy on Cloudflare Pages / Vercel (Static Hosting)

Static hosts can't run the Java server, so the deployed site serves the `web/` folder as a
static site and `web/mock-api.js` provides the same `/api/*` endpoints inside the browser
(data is persisted in `localStorage`).

- **Cloudflare Pages**: `wrangler pages deploy web --project-name=oop-project` (output directory: `web`).
- **Vercel**: `vercel.json` -> `outputDirectory: web`, Framework = Other, no build command needed.

When the Java server is running locally, `mock-api.js` detects it and stays out of the way.
