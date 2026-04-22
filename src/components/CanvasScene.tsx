import { useEffect, useMemo, useRef } from "react";
import type { GraphEdge, MeshNode, VisualHop } from "../mesh/types";

interface CanvasSceneProps {
  nodes: MeshNode[];
  edges: GraphEdge[];
  visualHops: VisualHop[];
}

function positionFor(node: MeshNode, width: number, height: number) {
  return {
    x: node.x * width,
    y: node.y * height,
  };
}

export default function CanvasScene({ nodes, edges, visualHops }: CanvasSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeNodes = useMemo(() => nodes.filter((node) => node.online), [nodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) {
        return;
      }
      const { width, height } = parent.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(width * ratio));
      canvas.height = Math.max(1, Math.floor(height * ratio));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }

    let frame = 0;

    const draw = (timestamp: number) => {
      const parent = canvas.parentElement;
      if (!parent) {
        frame = window.requestAnimationFrame(draw);
        return;
      }

      const width = parent.clientWidth;
      const height = parent.clientHeight;

      context.clearRect(0, 0, width, height);

      const background = context.createLinearGradient(0, 0, width, height);
      background.addColorStop(0, "rgba(3, 9, 14, 0.95)");
      background.addColorStop(1, "rgba(5, 18, 28, 0.95)");
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);

      context.save();
      context.globalAlpha = 0.35;
      context.strokeStyle = "rgba(127, 255, 212, 0.08)";
      context.lineWidth = 1;
      const gridSize = 40;
      for (let x = 0; x < width; x += gridSize) {
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x, height);
        context.stroke();
      }
      for (let y = 0; y < height; y += gridSize) {
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
      }
      context.restore();

      for (const edge of edges) {
        const from = nodes.find((node) => node.id === edge.from);
        const to = nodes.find((node) => node.id === edge.to);
        if (!from || !to || !from.online || !to.online) {
          continue;
        }

        const start = positionFor(from, width, height);
        const end = positionFor(to, width, height);
        const line = context.createLinearGradient(start.x, start.y, end.x, end.y);
        line.addColorStop(0, "rgba(127, 255, 212, 0.08)");
        line.addColorStop(0.5, "rgba(68, 199, 255, 0.18)");
        line.addColorStop(1, "rgba(127, 255, 212, 0.08)");
        context.strokeStyle = line;
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
      }

      for (const hop of visualHops) {
        const age = timestamp - hop.startedAt;
        if (age < 0 || age > hop.duration) {
          continue;
        }

        const progress = Math.min(1, age / hop.duration);
        const from = nodes.find((node) => node.id === hop.fromId);
        const to = nodes.find((node) => node.id === hop.toId);
        if (!from || !to) {
          continue;
        }

        const start = positionFor(from, width, height);
        const end = positionFor(to, width, height);
        const x = start.x + (end.x - start.x) * progress;
        const y = start.y + (end.y - start.y) * progress;
        const glow = hop.kind === "chat" ? "rgba(127,255,212,0.95)" : "rgba(255,190,110,0.95)";
        const tail = hop.kind === "chat" ? "rgba(68,199,255,0.35)" : "rgba(255,190,110,0.28)";

        context.save();
        context.shadowBlur = 18;
        context.shadowColor = glow;
        context.strokeStyle = tail;
        context.lineWidth = 3;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(x, y);
        context.stroke();

        context.fillStyle = glow;
        context.beginPath();
        context.arc(x, y, 4 + progress * 2, 0, Math.PI * 2);
        context.fill();
        context.restore();
      }

      const pulse = 0.5 + 0.5 * Math.sin(timestamp / 420);
      for (const node of activeNodes) {
        const pos = positionFor(node, width, height);
        const radius = node.isLocal ? 12 : 9;
        const halo = node.isLocal ? 26 + pulse * 8 : 18 + pulse * 6;
        const fill = `hsla(${node.hue}, 100%, ${node.isLocal ? 76 : 66}%, 1)`;
        const haloFill = `hsla(${node.hue}, 100%, 68%, ${0.14 + pulse * 0.12})`;
        const caption = node.label || node.id.slice(0, 5);

        context.save();
        context.shadowBlur = 26;
        context.shadowColor = fill;
        context.fillStyle = haloFill;
        context.beginPath();
        context.arc(pos.x, pos.y, halo, 0, Math.PI * 2);
        context.fill();

        context.fillStyle = fill;
        context.beginPath();
        context.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
        context.fill();

        context.strokeStyle = "rgba(235,255,252,0.85)";
        context.lineWidth = node.isLocal ? 2 : 1.2;
        context.beginPath();
        context.arc(pos.x, pos.y, radius + 4, 0, Math.PI * 2);
        context.stroke();

        context.shadowBlur = 0;
        context.fillStyle = "rgba(235,255,252,0.78)";
        context.font = '600 11px "Space Grotesk", "SF Pro Display", "Segoe UI Variable", sans-serif';
        context.fillText(caption, pos.x + 14, pos.y - 12);
        context.restore();
      }

      frame = window.requestAnimationFrame(draw);
    };

    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, [activeNodes, edges, nodes, visualHops]);

  return <canvas ref={canvasRef} className="mesh-canvas" />;
}
