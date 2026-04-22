export type NodeId = string;

export interface MeshNode {
  id: NodeId;
  label: string;
  x: number;
  y: number;
  hue: number;
  online: boolean;
  isLocal?: boolean;
}

export interface GraphEdge {
  from: NodeId;
  to: NodeId;
  weight: number;
}

export type PacketKind = "chat" | "ack";

export interface MeshPacket {
  id: string;
  kind: PacketKind;
  sourceId: NodeId;
  destinationId: NodeId;
  route: NodeId[];
  trace: NodeId[];
  iv: string;
  ciphertext: string;
  createdAt: number;
}

export interface VisualHop {
  id: string;
  fromId: NodeId;
  toId: NodeId;
  kind: PacketKind;
  startedAt: number;
  duration: number;
}

export interface ChatLogEntry {
  id: string;
  direction: "outbound" | "inbound";
  status: "queued" | "routed" | "delivered" | "received" | "failed";
  fromId: NodeId;
  toId: NodeId;
  text: string;
  route: NodeId[];
  timestamp: number;
}
