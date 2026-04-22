import { useEffect, useMemo, useState } from "react";
import CanvasScene from "./components/CanvasScene";
import QrCodePanel from "./components/QRCodePanel";
import { randomToken } from "./mesh/crypto";
import { useGhostMesh } from "./mesh/useGhostMesh";

function getOrCreateRoom() {
  const url = new URL(window.location.href);
  const queryRoom = url.searchParams.get("room");
  const storedRoom = window.localStorage.getItem("ghost-protocol-room");
  const roomId = queryRoom || storedRoom || randomToken(8);

  if (!queryRoom) {
    url.searchParams.set("room", roomId);
    window.history.replaceState({}, "", url.toString());
  }

  window.localStorage.setItem("ghost-protocol-room", roomId);
  return roomId;
}

export default function App() {
  const [roomId] = useState(() => getOrCreateRoom());
  const [destinationId, setDestinationId] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);

  const mesh = useGhostMesh(roomId);
  const shareUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    return url.toString();
  }, [roomId]);

  useEffect(() => {
    document.title = `Ghost Protocol · ${roomId}`;
  }, [roomId]);

  useEffect(() => {
    if (!destinationId && mesh.availableDestinations.length > 0) {
      setDestinationId(mesh.availableDestinations[0].id);
    }
  }, [destinationId, mesh.availableDestinations]);

  async function copyJoinLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  async function onSend() {
    if (!destinationId || !message.trim()) {
      return;
    }

    await mesh.sendMessage(destinationId, message);
    setMessage("");
  }

  const latestEntry = mesh.chatLog[0];
  const localNode = mesh.selfNode;

  return (
    <div className="app-shell">
      <div className="ambient ambient-left" />
      <div className="ambient ambient-right" />

      <header className="topbar">
        <div>
          <div className="eyebrow">WebRTC mesh demo</div>
          <h1>Ghost Protocol</h1>
        </div>

        <div className="status-pill">
          <span className={`status-dot ${mesh.ready ? "live" : "boot"}`} />
          <span>{mesh.connectionState}</span>
        </div>
      </header>

      <main className="layout">
        <section className="panel hero-panel">
          <div className="hero-copy">
            <div className="metric-row">
              <div className="metric">
                <span>Room</span>
                <strong>{roomId}</strong>
              </div>
              <div className="metric">
                <span>Peers</span>
                <strong>{mesh.peerCount}</strong>
              </div>
              <div className="metric">
                <span>Encryption</span>
                <strong>AES-GCM</strong>
              </div>
            </div>

            <p className="lead">
              Devices negotiate WebRTC links, share keys over the mesh, and forward encrypted packets
              hop by hop. Relay nodes only see routing metadata.
            </p>

            <div className="mini-grid">
              <div className="mini-card">
                <span>Local node</span>
                <strong>{localNode?.label || "Booting"}</strong>
              </div>
              <div className="mini-card">
                <span>Node id</span>
                <strong>{mesh.selfId.slice(0, 10) || "..."}</strong>
              </div>
              <div className="mini-card">
                <span>Route depth</span>
                <strong>{mesh.outboundPath.length ? `${mesh.outboundPath.length - 1} hops` : "Idle"}</strong>
              </div>
            </div>
          </div>

          <div className="qr-wrap">
            <QrCodePanel value={shareUrl} />
            <div className="qr-actions">
              <button className="secondary-button" onClick={copyJoinLink} type="button">
                {copied ? "Link copied" : "Copy join link"}
              </button>
            </div>
          </div>
        </section>

        <section className="panel stage-panel">
          <CanvasScene nodes={mesh.nodes} edges={mesh.graphEdges} visualHops={mesh.visualHops} />
        </section>

        <section className="panel control-panel">
          <div className="panel-header">
            <h2>Send packet</h2>
            <span className="subtle">Encrypted end-to-end</span>
          </div>

          <label className="field">
            <span>Destination</span>
            <select value={destinationId} onChange={(event) => setDestinationId(event.target.value)}>
              <option value="">Select a peer</option>
              {mesh.availableDestinations.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.label} · {node.id.slice(0, 5)}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Message</span>
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Transmit a line across the mesh..."
              rows={5}
            />
          </label>

          <button className="primary-button" onClick={onSend} type="button" disabled={!destinationId || !message.trim()}>
            Launch signal
          </button>

          <div className="message-feed">
            <div className="panel-header">
              <h2>Recent traffic</h2>
              <span className="subtle">Last {mesh.chatLog.length} packets</span>
            </div>

            <div className="feed-list">
              {mesh.chatLog.length === 0 ? (
                <div className="empty-state">No packets yet. Join another device and route a message.</div>
              ) : (
                mesh.chatLog.map((entry) => {
                  const peer = mesh.nodes.find((node) => node.id === (entry.direction === "outbound" ? entry.toId : entry.fromId));
                  return (
                    <div className="feed-item" key={entry.id}>
                      <div className="feed-top">
                        <span className={`feed-badge ${entry.status}`}>{entry.status}</span>
                        <span className="feed-peer">{peer?.label || entry.toId.slice(0, 8)}</span>
                      </div>
                      <p>{entry.text || "Handshake / delivery acknowledgement"}</p>
                      <code>{entry.route.length ? entry.route.map((id) => id.slice(0, 4)).join(" → ") : "no route"}</code>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <span>Signaling via Socket.io on the same origin. Traffic payloads are opaque to relays.</span>
        <span>{latestEntry ? `Latest ${latestEntry.direction}: ${latestEntry.status}` : "Awaiting first transmission"}</span>
      </footer>
    </div>
  );
}
