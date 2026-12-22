import { linkifyParts } from "../utils/linkify";

// Message text with its URLs turned into links (P6).
//
// The parts are rendered as React children, so the text stays text: a contact
// cannot text us markup and have it rendered. rel="noopener noreferrer" keeps
// the opened page away from window.opener and off the referrer.
export default function Linkified({ text }) {
  const parts = linkifyParts(text);

  if (!parts.length) return null;

  return (
    <>
      {parts.map((part, i) =>
        part.type === "link" ? (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            // The bubble is not clickable, but the chat around it reacts to
            // clicks; keep the link's click to itself.
            onClick={(e) => e.stopPropagation()}
          >
            {part.value}
          </a>
        ) : (
          part.value
        )
      )}
    </>
  );
}
