import { useEffect, useState } from "react";
import QRCode from "qrcode";

interface QrCodePanelProps {
  value: string;
}

export default function QrCodePanel({ value }: QrCodePanelProps) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let cancelled = false;

    QRCode.toDataURL(value, {
      width: 320,
      margin: 2,
      color: {
        dark: "#D9FFF7",
        light: "#061018",
      },
    })
      .then((result) => {
        if (!cancelled) {
          setDataUrl(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl("");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [value]);

  return (
    <div className="qr-card">
      <div className="qr-copy">Scan to join this mesh</div>
      <div className="qr-shell">
        {dataUrl ? <img alt="Join QR code" className="qr-image" src={dataUrl} /> : <div className="qr-fallback" />}
      </div>
      <code className="join-link">{value}</code>
    </div>
  );
}
