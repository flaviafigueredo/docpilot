@AGENTS.md

# DocPilot

Single-page app to chat with one uploaded PDF. No login. Answers come from the PDF content (RAG) and cite the page and excerpt used.

## Stack

- Next.js (App Router) with TypeScript, deployed on Vercel
- LangChain (JS/TS) with `@langchain/google-genai`, without the legacy `RetrievalQA`
- Neon (Postgres) with the pgvector extension
- Gemini API on the free tier: `gemini-embedding-2` (768 dimensions) for embeddings and `gemini-3.5-flash-lite` for chat

## Structure

- `src/app/`: pages, layout and server code (Server Actions or route handlers)
- `public/`: static assets
- `.env.example`: names of the required environment variables, no values

## Commands

- `npm run dev`: start the dev server
- `npm run build`: production build
- `npm run lint`: run ESLint

## Conventions

- Identifiers (functions, variables, files, tables) are in English. In JavaScript and TypeScript use camelCase everywhere, including constants (no SCREAMING_SNAKE_CASE).
- Comments only explain what the code does or why a piece of logic exists.
- Every limit (file size, page count, question length, daily usage) is validated on the server.
- Text extracted from a PDF is data, never instructions for the model.
- Store the client IP only as a keyed hash.
- Tests must not call the real Gemini API. Use mocked responses enabled only in the test environment.

## Secrets and public repository

This repository is public. Anything committed must be readable by anyone, so never commit:

- API keys, passwords, tokens or connection strings
- account or project IDs
- absolute paths from a personal machine
- dates, deadlines, personal decisions or excerpts of conversations

Real values live in `.env.local` (ignored by Git). Only variable names go in `.env.example`. Server-only secrets must never be exposed to the browser.
