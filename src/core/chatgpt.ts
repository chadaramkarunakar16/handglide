/**
 * "Continue with ChatGPT": OpenAI's sign-in for open-source apps, which lets a Plus or Pro user's own plan pay for
 * requests. https://developers.openai.com/siwc/token-sharing-open-source
 * No Electron in here: the browser is opened and the credentials are stored by the caller.
 */
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import http from "node:http";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;
const API = "https://api.openai.com/v1";
const USE_PLAN = "chatgpt.tokens.use.direct";
const SCOPE = `openid profile email offline_access resource.invoke ${USE_PLAN}`;

export interface Account {
  /** Issued to this user for this app. */
  clientId: string;
  /** This installation. */
  hostId: string;
  subject: string;
  email: string;
  idToken: string;
  access: string;
  refresh: string;
  expires: number;
}

const b64 = (b: Buffer) => b.toString("base64url");
export const newHostId = () => `urn:uuid:${randomUUID()}`;

async function form(url: string, fields: Record<string, string>, fetcher: typeof fetch): Promise<any> {
  const r = await fetcher(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString(), signal: AbortSignal.timeout(20_000) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`ChatGPT sign-in failed: ${String(j.error_description ?? j.error?.message ?? j.error ?? r.status).slice(0, 160)}`);
  return j;
}

/** Signature, issuer, audience, expiry and nonce, as OpenAI asks. */
export async function readIdToken(token: string, clientId: string, nonce: string | null, fetcher: typeof fetch = fetch): Promise<{ sub: string; email: string }> {
  const bad = (why: string) => new Error(`ChatGPT sign-in failed: the identity ${why}`);
  const [head = "", payload = "", signature = ""] = token.split(".");
  const h = JSON.parse(Buffer.from(head, "base64url").toString());
  const p = JSON.parse(Buffer.from(payload, "base64url").toString());
  const found: any = await (await fetcher(DISCOVERY, { signal: AbortSignal.timeout(20_000) })).json();
  if (!String(found.jwks_uri).startsWith(`${ISSUER}/`)) throw bad("keys could not be found");
  const keys: any = await (await fetcher(found.jwks_uri, { signal: AbortSignal.timeout(20_000) })).json();
  const jwk = keys.keys?.find((k: any) => k.kid === h.kid);
  if (h.alg !== "RS256" || !jwk) throw bad("is signed in a way that cannot be checked");
  if (!verify("RSA-SHA256", Buffer.from(`${head}.${payload}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"))) throw bad("has a wrong signature");
  if (p.iss !== ISSUER || ![p.aud].flat().includes(clientId)) throw bad("was made for someone else");
  if (!(p.exp * 1000 > Date.now())) throw bad("has expired");
  if (nonce !== null && p.nonce !== nonce) throw bad("does not match this attempt");
  return { sub: String(p.sub), email: String(p.email ?? "") };
}

function account(tokens: any, base: Pick<Account, "clientId" | "hostId" | "subject" | "email"> & Partial<Account>): Account {
  return {
    ...base,
    idToken: String(tokens.id_token ?? base.idToken ?? ""),
    access: String(tokens.access_token),
    refresh: String(tokens.refresh_token ?? base.refresh ?? ""),
    expires: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
  };
}

/** Opens the browser and waits for the user to approve. `old` signs the same account in again. */
export async function signIn(hostId: string, openBrowser: (url: string) => void, old: Account | null = null, fetcher: typeof fetch = fetch, waitMs = 5 * 60_000): Promise<Account> {
  const state = b64(randomBytes(24));
  const nonce = b64(randomBytes(24));
  const verifier = b64(randomBytes(48));
  const server = http.createServer();
  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  const redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}/auth/callback`;
  const query = new URLSearchParams({
    client_id: old?.clientId ?? "dynamic_agent_client",
    ...(old ? { id_token_hint: old.idToken } : { agent_name_hint: "HandGlide" }),
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: redirect,
    scope: SCOPE,
    resource: API,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: b64(createHash("sha256").update(verifier).digest()),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const back = new Promise<URLSearchParams>((done, fail) => {
      timer = setTimeout(() => fail(new Error("ChatGPT sign-in was not finished in time")), waitMs);
      server.on("request", (req, res) => {
        const url = new URL(req.url ?? "/", redirect);
        // anything else on this port, or an answer to another attempt, is ignored
        if (url.pathname !== "/auth/callback" || url.searchParams.get("state") !== state) return void res.writeHead(404).end();
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<p style='font:16px system-ui'>Done. You can close this tab and go back to HandGlide.</p>");
        done(url.searchParams);
      });
    });
    openBrowser(`${AUTHORIZE}?${query}`);
    const got = await back;
    if (got.get("error")) throw new Error("ChatGPT sign-in was not allowed");
    const clientId = got.get("client_id") ?? old?.clientId ?? "";
    if (!clientId || clientId === "dynamic_agent_client" || (old && clientId !== old.clientId)) throw new Error("ChatGPT sign-in failed: the registration was not completed");
    const tokens = await form(TOKEN, { grant_type: "authorization_code", client_id: clientId, code: got.get("code") ?? "", code_verifier: verifier, redirect_uri: redirect, resource: API }, fetcher);
    const who = await readIdToken(String(tokens.id_token), clientId, nonce, fetcher);
    if (old && who.sub !== old.subject) throw new Error("ChatGPT sign-in failed: that is a different account");
    if (!String(tokens.scope ?? "").split(" ").includes(USE_PLAN)) throw new Error("Signed in, but use of your ChatGPT plan was not allowed. Sign in again and allow it.");
    return account(tokens, { clientId, hostId, subject: who.sub, email: who.email });
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export const refresh = async (a: Account, fetcher: typeof fetch = fetch): Promise<Account> =>
  account(await form(TOKEN, { grant_type: "refresh_token", client_id: a.clientId, refresh_token: a.refresh, resource: API }, fetcher), a);

/** Ends the session at OpenAI. False when that could not be confirmed. */
export async function signOut(a: Account, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const found: any = await (await fetcher(DISCOVERY, { signal: AbortSignal.timeout(10_000) })).json();
    if (!String(found.revocation_endpoint).startsWith(`${ISSUER}/`)) return false;
    const r = await fetcher(found.revocation_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: a.refresh, token_type_hint: "refresh_token", client_id: a.clientId }).toString(), signal: AbortSignal.timeout(10_000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** The models this account may use, best first as OpenAI orders them. */
export async function models(access: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const r = await fetcher(`${API}/models`, { headers: { authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(20_000) });
  const j: any = await r.json().catch(() => ({}));
  return (Array.isArray(j.models) ? j.models : []).filter((m: any) => m.visibility === "list" && typeof m.slug === "string").map((m: any) => m.slug);
}

/** The light model is preferred, to go easy on the user's plan. */
export const pickModel = (all: string[]): string => all.find((m) => /luna|mini/.test(m)) ?? all.at(-1) ?? "";
