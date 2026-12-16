/** Rock, paper, scissors: the app picks its own move before the camera looks, so it cannot cheat. */
import { askJson } from "./check.ts";
import type { Llm } from "./providers.ts";

export const MOVES = ["rock", "paper", "scissors"] as const;
export type Move = (typeof MOVES)[number];
export type Winner = "you" | "me" | "draw";

export const pick = (random = Math.random): Move => MOVES[Math.floor(random() * MOVES.length)] ?? "rock";

export function winner(you: Move, me: Move): Winner {
  if (you === me) return "draw";
  return MOVES[(MOVES.indexOf(me) + 1) % 3] === you ? "you" : "me";
}

export function handRequest(jpegBase64: string) {
  const ask = "A player is showing a rock, paper, scissors hand sign to the camera. Which is it? rock is a closed fist, paper a flat open hand, scissors two fingers out. Answer none if no hand is clearly showing one of them.";
  return {
    contents: [{ parts: [{ text: ask }, { inlineData: { mimeType: "image/jpeg", data: jpegBase64 } }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: { type: "OBJECT", properties: { hand: { type: "STRING", enum: [...MOVES, "none"] } }, required: ["hand"] },
    },
  };
}

/** null when no hand could be read. */
export async function readHand(key: string | Llm, jpeg: Buffer, fetcher: typeof fetch = fetch): Promise<Move | null> {
  const j = await askJson(key, handRequest(jpeg.toString("base64")), fetcher);
  return MOVES.find((m) => m === j?.hand) ?? null;
}
