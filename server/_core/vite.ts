import express, { type Express } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { sendAppPage, staticHeaders } from "../fast-delivery";

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  // Nur in der Entwicklung geladen, damit der Produktionsbuild kein Vite benötigt.
  const configModule = "../../vite.config"; // variabler Pfad: bleibt außerhalb des Produktionsbundles
  const [{ createServer: createViteServer }, { default: viteConfig }] = await Promise.all([import("vite"), import(/* @vite-ignore */ configModule)]);
  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express, distPath: string =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public")) {
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // v557: Programmdateien („assets“) behält der Browser ein Jahr, die Seite selbst fragt er jedes Mal kurz nach (server/fast-delivery.ts)
  app.use(express.static(distPath, { setHeaders: staticHeaders }));

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    sendAppPage(res, distPath);
  });
}
