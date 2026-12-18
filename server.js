// Tiny static server (no dependencies). Run: node server.js  ->  http://localhost:3000
const http = require("http"), fs = require("fs"), path = require("path");
const types = { ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css",
  ".json":"application/json", ".wasm":"application/wasm", ".onnx":"application/octet-stream" };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  const file = path.join(__dirname, path.normalize(p));
  if (!file.startsWith(__dirname)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      // lets onnxruntime-web use multiple threads (faster)
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp"
    });
    res.end(data);
  });
}).listen(3000, () => console.log("Open http://localhost:3000"));
