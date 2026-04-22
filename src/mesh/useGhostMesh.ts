import { useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { buildOverlayGraph, findShortestPath } from "./routing";
import type { ChatLogEntry, GraphEdge, MeshNode, MeshPacket, NodeId, VisualHop } from "./types";
import { createIdentity, decryptJson, deriveAesKey, encryptJson, importPublicKey } from "./crypto";

type RoutePayload = {
  type: "hello" | "route";
  publicKeyJwk?: JsonWebKey;
  node?: MeshNode;
  packet?: MeshPacket;
};

type PacketBody = {
  text: string;
  sentAt: number;
  fromLabel: string;
};

type AckBody = {
  deliveredAt: number;
  originalMessageId: string;
};

function upsertNode(list: MeshNode[], node: MeshNode) {
  const next = [...list];
  const index = next.findIndex((candidate) => candidate.id === node.id);
  if (index === -1) {
    next.push(node);
  } else {
    next[index] = {
      ...next[index],
      ...node,
    };
  }
  return next;
}

function colorFromId(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return 180 + Math.abs(hash % 70);
}

function randomNodePosition() {
  return {
    x: 0.2 + Math.random() * 0.6,
    y: 0.2 + Math.random() * 0.6,
  };
}

function makeLocalLabel() {
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `Ghost-${suffix}`;
}

export function useGhostMesh(roomId: string) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [selfId, setSelfId] = useState<string>("");
  const [selfNode, setSelfNode] = useState<MeshNode | null>(null);
  const [nodes, setNodes] = useState<MeshNode[]>([]);
  const [chatLog, setChatLog] = useState<ChatLogEntry[]>([]);
  const [visualHops, setVisualHops] = useState<VisualHop[]>([]);
  const [connectionState, setConnectionState] = useState("booting");
  const [ready, setReady] = useState(false);
  const [identityReady, setIdentityReady] = useState(false);

  const nodesRef = useRef<MeshNode[]>([]);
  const selfIdRef = useRef("");
  const socketRef = useRef<Socket | null>(null);
  const pcsRef = useRef(new Map<NodeId, RTCPeerConnection>());
  const channelsRef = useRef(new Map<NodeId, RTCDataChannel>());
  const peerPublicKeysRef = useRef(new Map<NodeId, JsonWebKey>());
  const pairKeysRef = useRef(new Map<NodeId, CryptoKey>());
  const helloSentRef = useRef(new Set<NodeId>());
  const identityRef = useRef<{ privateKey: CryptoKey; publicKeyJwk: JsonWebKey } | null>(null);
  const localNodeRef = useRef<MeshNode | null>(null);
  const pendingAcksRef = useRef(new Map<string, string>());

  const localLabel = useMemo(() => makeLocalLabel(), []);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    selfIdRef.current = selfId;
  }, [selfId]);

  useEffect(() => {
    let cancelled = false;

    createIdentity()
      .then((identity) => {
        if (cancelled) {
          return;
        }

        identityRef.current = identity;
        setIdentityReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setConnectionState("crypto unavailable");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!identityReady) {
      return;
    }

    const connection = io({
      transports: ["websocket"],
    });

    socketRef.current = connection;
    setSocket(connection);
    setConnectionState("connecting");

    connection.on("connect", () => {
      setSelfId(connection.id);
      const position = randomNodePosition();
      const node: MeshNode = {
        id: connection.id,
        label: localLabel,
        x: position.x,
        y: position.y,
        hue: colorFromId(connection.id),
        online: true,
        isLocal: true,
      };

      localNodeRef.current = node;
      setSelfNode(node);
      setNodes((current) => upsertNode(current, node));
      connection.emit("room:join", {
        roomId,
        node,
      });
      connection.emit("node:meta", node);
      setConnectionState("mesh negotiation");
    });

    connection.on("room:peers", ({ peers }) => {
      setNodes((current) => {
        let next = current;
        for (const peer of peers as MeshNode[]) {
          next = upsertNode(next, {
            ...peer,
            hue: peer.hue ?? colorFromId(peer.id),
            online: true,
            isLocal: peer.id === connection.id,
          });
        }
        return next;
      });

      for (const peer of peers as MeshNode[]) {
        void ensurePeerConnection(peer.id).catch(() => undefined);
      }
      setReady(true);
      setConnectionState("live");
    });

    connection.on("peer:joined", ({ peerId, node }) => {
      if (!peerId) {
        return;
      }

      if (node) {
        setNodes((current) =>
          upsertNode(current, {
            ...node,
            id: peerId,
            hue: node.hue ?? colorFromId(peerId),
            online: true,
          })
        );
      } else {
        setNodes((current) =>
          upsertNode(current, {
            id: peerId,
            label: `Ghost-${peerId.slice(0, 4).toUpperCase()}`,
            x: 0.2 + Math.random() * 0.6,
            y: 0.2 + Math.random() * 0.6,
            hue: colorFromId(peerId),
            online: true,
          })
        );
      }

      void ensurePeerConnection(peerId).catch(() => undefined);
    });

    connection.on("node:meta", ({ peerId, node }) => {
      if (!peerId || !node) {
        return;
      }

      setNodes((current) =>
        upsertNode(current, {
          ...node,
          id: peerId,
          hue: node.hue ?? colorFromId(peerId),
          online: true,
        })
      );
    });

    connection.on("peer:left", ({ peerId }) => {
      if (!peerId) {
        return;
      }

      setNodes((current) =>
        current.map((node) =>
          node.id === peerId
            ? {
                ...node,
                online: false,
              }
            : node
        )
      );
      cleanupPeer(peerId);
    });

    connection.on("signal", async (payload) => {
      const { from, description, candidate } = payload as {
        from: NodeId;
        description?: RTCSessionDescriptionInit | null;
        candidate?: RTCIceCandidateInit | null;
      };

      try {
        const pc = await ensurePeerConnection(from);
        if (description) {
          await pc.setRemoteDescription(new RTCSessionDescription(description));
          if (description.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            connection.emit("signal", {
              to: from,
              description: pc.localDescription,
            });
          }
        }

        if (candidate) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            // Ignore late ICE candidates after teardown.
          }
        }
      } catch {
        // Ignore negotiation failures during teardown.
      }
    });

    connection.on("disconnect", () => {
      setConnectionState("offline");
      setReady(false);
    });

    return () => {
      connection.removeAllListeners();
      connection.close();
      socketRef.current = null;
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
      channelsRef.current.forEach((channel) => channel.close());
      channelsRef.current.clear();
      peerPublicKeysRef.current.clear();
      pairKeysRef.current.clear();
      helloSentRef.current.clear();
    };
  }, [identityReady, localLabel, roomId]);

  useEffect(() => {
    if (!identityReady) {
      return;
    }

    for (const [peerId, channel] of channelsRef.current) {
      if (channel.readyState === "open") {
        void sendHello(peerId);
      }
    }
  }, [identityReady]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now();
      setVisualHops((current) => current.filter((hop) => now - hop.startedAt < hop.duration + 1500));
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  async function ensurePeerConnection(peerId: NodeId) {
    const existing = pcsRef.current.get(peerId);
    if (existing) {
      return existing;
    }

    const connection = socketRef.current;
    if (!connection) {
      throw new Error("socket unavailable");
    }

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    });

    pcsRef.current.set(peerId, pc);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        connection.emit("signal", {
          to: peerId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed" || pc.connectionState === "disconnected") {
        cleanupPeer(peerId);
      }
    };

    pc.ondatachannel = (event) => {
      registerChannel(peerId, event.channel);
    };

    const shouldInitiate = selfIdRef.current.localeCompare(peerId) < 0;
    if (shouldInitiate) {
      const channel = pc.createDataChannel("ghost", {
        ordered: true,
      });
      registerChannel(peerId, channel);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      connection.emit("signal", {
        to: peerId,
        description: pc.localDescription,
      });
    }

    return pc;
  }

  function cleanupPeer(peerId: NodeId) {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.close();
      pcsRef.current.delete(peerId);
    }

    const channel = channelsRef.current.get(peerId);
    if (channel) {
      channel.close();
      channelsRef.current.delete(peerId);
    }

    peerPublicKeysRef.current.delete(peerId);
    pairKeysRef.current.delete(peerId);
    helloSentRef.current.delete(peerId);
  }

  function registerChannel(peerId: NodeId, channel: RTCDataChannel) {
    channelsRef.current.set(peerId, channel);

    channel.onopen = () => {
      sendHello(peerId);
    };

    channel.onmessage = async (event) => {
      const data = JSON.parse(event.data) as RoutePayload;

      if (data.type === "hello" && data.publicKeyJwk && data.node) {
        peerPublicKeysRef.current.set(peerId, data.publicKeyJwk);
        setNodes((current) =>
          upsertNode(current, {
            ...data.node,
            id: peerId,
            online: true,
            hue: data.node.hue ?? colorFromId(peerId),
          })
        );
        await tryDeriveKey(peerId);
        return;
      }

      if (data.type === "route" && data.packet) {
        await handlePacket(peerId, data.packet);
      }
    };

    channel.onclose = () => {
      channelsRef.current.delete(peerId);
    };

    channel.onerror = () => {
      cleanupPeer(peerId);
    };

    sendHello(peerId);
  }

  async function sendHello(peerId: NodeId) {
    if (helloSentRef.current.has(peerId)) {
      return;
    }

    const channel = channelsRef.current.get(peerId);
    const identity = identityRef.current;

    if (!channel || channel.readyState !== "open" || !identity) {
      return;
    }

    const node = localNodeRef.current;
    if (!node) {
      return;
    }

    channel.send(
      JSON.stringify({
        type: "hello",
        publicKeyJwk: identity.publicKeyJwk,
        node,
      } satisfies RoutePayload)
    );
    helloSentRef.current.add(peerId);
    await tryDeriveKey(peerId);
  }

  async function tryDeriveKey(peerId: NodeId) {
    if (pairKeysRef.current.has(peerId)) {
      return pairKeysRef.current.get(peerId);
    }

    const identity = identityRef.current;
    const peerPublicKeyJwk = peerPublicKeysRef.current.get(peerId);
    if (!identity || !peerPublicKeyJwk) {
      return null;
    }

    const publicKey = await importPublicKey(peerPublicKeyJwk);
    const sharedKey = await deriveAesKey(identity.privateKey, publicKey);
    pairKeysRef.current.set(peerId, sharedKey);
    return sharedKey;
  }

  async function forwardPacket(packet: MeshPacket) {
    const currentNodeId = selfIdRef.current;
    const currentRoute = packet.route;
    let currentIndex = currentRoute.indexOf(currentNodeId);
    let nextHop = currentRoute[currentIndex + 1];

    if (currentIndex < 0) {
      const repairedRoute = findShortestPath(nodesRef.current, currentNodeId, packet.destinationId, 3, new Set(packet.trace));
      if (repairedRoute.length < 2) {
        return;
      }
      packet.route = repairedRoute;
      currentIndex = 0;
      nextHop = repairedRoute[1];
    }

    if (!nextHop) {
      return;
    }

    const channel = channelsRef.current.get(nextHop);
    if (!channel || channel.readyState !== "open") {
      const reroute = findShortestPath(nodesRef.current, currentNodeId, packet.destinationId, 3, new Set(packet.trace));
      if (reroute.length < 2) {
        appendLog({
          id: packet.id,
          direction: "outbound",
          status: "failed",
          fromId: packet.sourceId,
          toId: packet.destinationId,
          text: "",
          route: [],
          timestamp: Date.now(),
        });
        return;
      }

      packet.route = reroute;
      packet.trace = [...packet.trace, currentNodeId];
      await forwardPacket(packet);
      return;
    }

    setVisualHops((current) => [
      ...current,
      {
        id: `${packet.id}:${currentNodeId}:${nextHop}:${Date.now()}`,
        fromId: currentNodeId,
        toId: nextHop,
        kind: packet.kind,
        startedAt: performance.now(),
        duration: 850,
      },
    ]);

    channel.send(
      JSON.stringify({
        type: "route",
        packet,
      } satisfies RoutePayload)
    );
  }

  async function handlePacket(_fromPeerId: NodeId, packet: MeshPacket) {
    const currentNodeId = selfIdRef.current;
    if (!currentNodeId) {
      return;
    }

    if (packet.destinationId === currentNodeId) {
      const sourceKey = pairKeysRef.current.get(packet.sourceId) || (await tryDeriveKey(packet.sourceId));
      if (!sourceKey) {
        return;
      }

      const body = packet.kind === "chat"
        ? await decryptJson<PacketBody>(sourceKey, {
            iv: packet.iv,
            ciphertext: packet.ciphertext,
          })
        : await decryptJson<AckBody>(sourceKey, {
            iv: packet.iv,
            ciphertext: packet.ciphertext,
          });

      setVisualHops((current) => [
        ...current,
        {
          id: `${packet.id}:arrival:${Date.now()}`,
          fromId: packet.route[Math.max(0, packet.route.length - 2)] || packet.sourceId,
          toId: currentNodeId,
          kind: packet.kind,
          startedAt: performance.now(),
          duration: 950,
        },
      ]);

      if (packet.kind === "chat") {
        appendLog({
          id: packet.id,
          direction: "inbound",
          status: "received",
          fromId: packet.sourceId,
          toId: packet.destinationId,
          text: body.text,
          route: packet.route,
          timestamp: Date.now(),
        });

        await sendAck(packet.sourceId, packet.id);
      } else {
        const messageId = (body as AckBody).originalMessageId;
        pendingAcksRef.current.delete(messageId);
        setChatLog((current) =>
          current.map((entry) =>
            entry.id === messageId
              ? {
                  ...entry,
                  status: "delivered",
                }
              : entry
          )
        );
      }
      return;
    }

    const routedTrace = [...packet.trace, currentNodeId];
    const blocked = new Set(routedTrace);
    const route = findShortestPath(nodesRef.current, currentNodeId, packet.destinationId, 3, blocked);
    if (route.length < 2) {
      return;
    }

    packet.route = route;
    packet.trace = routedTrace;
    await forwardPacket(packet);
  }

  async function sendAck(destinationId: NodeId, originalMessageId: string) {
    const sourceKey = pairKeysRef.current.get(destinationId) || (await tryDeriveKey(destinationId));
    if (!sourceKey) {
      return;
    }

    const currentNodeId = selfIdRef.current;
    const route = findShortestPath(nodesRef.current, currentNodeId, destinationId, 3, new Set([currentNodeId]));
    if (route.length < 2) {
      return;
    }

    const payload = await encryptJson(sourceKey, {
      deliveredAt: Date.now(),
      originalMessageId,
    } satisfies AckBody);

    const packet: MeshPacket = {
      id: `${originalMessageId}:ack`,
      kind: "ack",
      sourceId: currentNodeId,
      destinationId,
      route,
      trace: [currentNodeId],
      iv: payload.iv,
      ciphertext: payload.ciphertext,
      createdAt: Date.now(),
    };

    await forwardPacket(packet);
  }

  async function sendMessage(destinationId: NodeId, text: string) {
    const currentNodeId = selfIdRef.current;
    const trimmed = text.trim();
    if (!trimmed || !destinationId || destinationId === currentNodeId) {
      return;
    }

    const destinationKey = pairKeysRef.current.get(destinationId) || (await tryDeriveKey(destinationId));
    if (!destinationKey) {
      appendLog({
        id: crypto.randomUUID(),
        direction: "outbound",
        status: "failed",
        fromId: currentNodeId,
        toId: destinationId,
        text: trimmed,
        route: [],
        timestamp: Date.now(),
      });
      return;
    }

    const route = findShortestPath(nodesRef.current, currentNodeId, destinationId, 3, new Set([currentNodeId]));
    if (route.length < 2) {
      appendLog({
        id: crypto.randomUUID(),
        direction: "outbound",
        status: "failed",
        fromId: currentNodeId,
        toId: destinationId,
        text: trimmed,
        route: [],
        timestamp: Date.now(),
      });
      return;
    }

    const messageId = crypto.randomUUID();
    const encrypted = await encryptJson(destinationKey, {
      text: trimmed,
      sentAt: Date.now(),
      fromLabel: localNodeRef.current?.label || "Ghost",
    } satisfies PacketBody);

    const packet: MeshPacket = {
      id: messageId,
      kind: "chat",
      sourceId: currentNodeId,
      destinationId,
      route,
      trace: [currentNodeId],
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
      createdAt: Date.now(),
    };

    pendingAcksRef.current.set(messageId, destinationId);
    appendLog({
      id: messageId,
      direction: "outbound",
      status: "routed",
      fromId: currentNodeId,
      toId: destinationId,
      text: trimmed,
      route,
      timestamp: Date.now(),
    });

    await forwardPacket(packet);
  }

  function appendLog(entry: ChatLogEntry) {
    setChatLog((current) => [entry, ...current].slice(0, 24));
  }

  const graphEdges = useMemo(() => buildOverlayGraph(nodes), [nodes]);

  const peerCount = nodes.filter((node) => node.online && !node.isLocal).length;
  const availableDestinations = nodes.filter((node) => node.online && node.id !== selfId);
  const outboundPath = chatLog.find((entry) => entry.direction === "outbound")?.route ?? [];

  return {
    socket,
    selfId,
    selfNode,
    nodes,
    graphEdges,
    chatLog,
    visualHops,
    peerCount,
    ready,
    identityReady,
    connectionState,
    availableDestinations,
    sendMessage,
    outboundPath,
    roomId,
  };
}
