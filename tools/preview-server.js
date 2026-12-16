const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const port = Number(process.env.PORT || 8000);
const files = {
  "/": ["tools/preview.html", "text/html; charset=utf-8"],
  "/jsnes.js": ["node_modules/jsnes/dist/jsnes.min.js", "text/javascript; charset=utf-8"],
  "/game.nes": [process.env.PREVIEW_ROM || "build/nes-rhythm-game.nes", "application/octet-stream"],
};

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

http.createServer((request, response) => {
  const file = files[request.url];
  if (!file) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  fs.readFile(path.join(root, file[0]), (error, data) => {
    if (error) {
      console.error(`Cannot read ${file[0]}: ${error.message}`);
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(`Cannot read ${file[0]}; install dependencies and build the selected ROM first.`);
      return;
    }
    response.writeHead(200, {
      "Content-Type": file[1],
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(data);
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`JSNES preview: http://127.0.0.1:${port}/`);
});
