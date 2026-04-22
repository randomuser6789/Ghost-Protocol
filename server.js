const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const { Server } = require("socket.io");

async function createApp() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: true,
      credentials: true,
    },
  });

  const rooms = new Map();

  const getRoom = (roomId) => {
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Map());
    }
    return rooms.get(roomId);
  };

  io.on("connection", (socket) => {
    socket.on("room:join", ({ roomId, node }) => {
      if (!roomId) {
        return;
      }

      socket.data.roomId = roomId;
      socket.data.node = node || null;
      socket.join(roomId);

      const room = getRoom(roomId);
      room.set(socket.id, node || null);

      const peers = [...room.entries()]
        .filter(([peerId]) => peerId !== socket.id)
        .map(([peerId, meta]) => ({
          ...(meta || {}),
          id: peerId,
        }));

      socket.emit("room:peers", {
        roomId,
        peers,
      });

      socket.to(roomId).emit("peer:joined", {
        peerId: socket.id,
        node: node || null,
      });
    });

    socket.on("node:meta", (node) => {
      const roomId = socket.data.roomId;
      if (!roomId) {
        return;
      }

      const room = getRoom(roomId);
      room.set(socket.id, node || null);

      socket.to(roomId).emit("node:meta", {
        peerId: socket.id,
        node: node || null,
      });
    });

    socket.on("signal", (payload) => {
      if (!payload || !payload.to) {
        return;
      }

      io.to(payload.to).emit("signal", {
        from: socket.id,
        description: payload.description || null,
        candidate: payload.candidate || null,
      });
    });

    socket.on("disconnect", () => {
      const roomId = socket.data.roomId;
      if (!roomId) {
        return;
      }

      const room = rooms.get(roomId);
      if (room) {
        room.delete(socket.id);
        if (room.size === 0) {
          rooms.delete(roomId);
        }
      }

      socket.to(roomId).emit("peer:left", {
        peerId: socket.id,
      });
    });
  });

  const isProduction = process.env.NODE_ENV === "production";

  if (isProduction) {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: "custom",
    });

    app.use(vite.middlewares);
    app.get("*", async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const template = fs.readFileSync(path.resolve(__dirname, "index.html"), "utf-8");
        const html = await vite.transformIndexHtml(url, template);
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (error) {
        next(error);
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => {
    console.log(`Ghost Protocol server running on http://localhost:${port}`);
  });
}

createApp().catch((error) => {
  console.error(error);
  process.exit(1);
});
