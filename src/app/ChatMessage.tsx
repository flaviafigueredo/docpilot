import type { Citation } from "@/lib/citation";
import styles from "./chat.module.css";

export type Message = { role: "user" | "assistant" | "error"; text: string; citations?: Citation[] };

// Todo texto entra como filho do React, que o mostra como texto puro (nunca como HTML).
export default function ChatMessage({ message }: { message: Message }) {
  return (
    <li className={styles.message} role={message.role === "error" ? "alert" : undefined}>
      <strong>{message.role === "user" ? "Você" : "DocPilot"}</strong>
      <p className={styles.text}>{message.text}</p>

      {message.citations && message.citations.length > 0 && (
        <div className={styles.citations}>
          <p>Trechos consultados:</p>
          <ul>
            {message.citations.map((citation, index) => (
              <li key={index}>
                Página {citation.pageNumber}: &ldquo;{citation.excerpt}&rdquo;
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}
