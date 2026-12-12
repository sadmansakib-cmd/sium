#!/bin/sh
# Compile everything and start the website on http://localhost:8080
mkdir -p out && javac -d out $(find src -name '*.java') && java -cp out web.WebServer "$@"
