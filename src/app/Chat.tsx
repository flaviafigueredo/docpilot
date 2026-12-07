"use client";

import { useEffect, useRef, useState, useTransition, type SubmitEvent } from "react";
import { maxQuestionLength } from "@/lib/chatLimits";
import { unexpectedErrorMessage } from "@/lib/pdfLimits";
import { askQuestion, resetSession } from "./chatActions";
import ChatMessage, { type Message } from "./ChatMessage";
import styles from "./chat.module.css";

type ChatProps = { sessionId: string; fileName: string; onReset: () => void };

export default function Chat({ sessionId, fileName, onReset }: ChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [isAsking, startAsking] = useTransition();
  const [isResetting, startResetting] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);
  const isBusy = isAsking || isResetting;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, isAsking]);

  function addMessage(message: Message) {
    setMessages((current) => [...current, message]);
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || isBusy) {
      return;
    }
    addMessage({ role: "user", text });
    setQuestion("");

    startAsking(async () => {
      try {
        const result = await askQuestion(sessionId, text);
        addMessage(
          result.status === "success"
            ? { role: "assistant", text: result.answer, citations: result.citations }
            : { role: "error", text: result.message },
        );
      } catch {
        addMessage({ role: "error", text: unexpectedErrorMessage });
      }
    });
  }

  function handleReset() {
    startResetting(async () => {
      try {
        const result = await resetSession(sessionId);
        if (result.status === "success") {
          onReset();
          return;
        }
      } catch {
        // A falha de rede cai na mesma mensagem genérica abaixo.
      }
      addMessage({ role: "error", text: unexpectedErrorMessage });
    });
  }

  return (
    <main className={styles.chat}>
      <header className={styles.header}>
        <h1 className={styles.fileName}>{fileName}</h1>
        <button type="button" onClick={handleReset} disabled={isBusy}>
          Trocar Arquivo
        </button>
      </header>

      <div className={styles.history}>
        <ul aria-live="polite">
          {messages.map((message, index) => (
            <ChatMessage key={index} message={message} />
          ))}
        </ul>
        {isAsking && <p role="status">Buscando resposta...</p>}
        <div ref={endRef} />
      </div>

      <form className={styles.footer} onSubmit={handleSubmit}>
        <input
          className={styles.input}
          type="text"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={maxQuestionLength}
          placeholder="Faça uma pergunta sobre este documento..."
          aria-label="Pergunta"
          disabled={isResetting}
        />
        <button type="submit" disabled={isBusy || !question.trim()}>
          Perguntar
        </button>
      </form>
    </main>
  );
}
