import { useEffect, useState } from "react";
import { apiFetchBlob } from "../services/api";

const INLINE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

const isImage = (contentType) =>
  INLINE_IMAGE_TYPES.includes(String(contentType || "").toLowerCase().split(";")[0].trim());

// One picture from an inbound MMS (P6).
//
// The file lives at Twilio, not on our server. /api/messages/:id/media/:index
// fetches it with the account credentials, and that route needs our bearer
// token, so this cannot be a plain <img src> — it loads the bytes and makes an
// object URL from them.
function MediaItem({ messageId, index, item }) {
  const [url, setUrl] = useState("");
  const [state, setState] = useState("loading");

  useEffect(() => {
    let revoked = false;
    let objectUrl = "";

    apiFetchBlob(`/api/messages/${messageId}/media/${index}`)
      .then((blob) => {
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setState("ready");
      })
      .catch(() => {
        if (!revoked) setState("failed");
      });

    return () => {
      // The blob stays in memory until it is revoked, and a long conversation
      // can mount a lot of these.
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [messageId, index]);

  if (state === "failed") {
    return (
      <div className="bubble-media-missing" role="note">
        This picture could not be loaded. It may no longer be at Twilio.
      </div>
    );
  }

  if (state === "loading") {
    return <div className="bubble-media-loading">Loading picture…</div>;
  }

  if (!isImage(item?.contentType)) {
    return (
      <a className="bubble-media-file" href={url} download>
        Download attachment
      </a>
    );
  }

  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="bubble-media-link">
      <img className="bubble-media" src={url} alt="Picture sent by the contact" loading="lazy" />
    </a>
  );
}

export default function MessageMedia({ messageId, media }) {
  if (!media?.length) return null;

  return (
    <div className="bubble-media-wrap">
      {media.map((item, i) => (
        <MediaItem key={`${messageId}-${i}`} messageId={messageId} index={i} item={item} />
      ))}
    </div>
  );
}
