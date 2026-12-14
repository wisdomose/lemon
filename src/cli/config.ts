// The headless CLI's own data folder and settings, kept apart from the desktop app's (whose keys are
// locked to its OS keychain through Electron). The folder is $LEMON_HOME, or ~/.lemon:
//   fonts/          the Google Fonts cache
//   config.json     provider keys, custom providers and the image model (written readable by you only)
//   mcp.json        the MCP servers the agents get, as Settings → MCP keeps them ({ "mcpServers": … })
//   mcp-sign-ins    sign-ins to those servers
//   comments/       each file's comments, as the app keeps them outside the .pen file
// Keys can also come from the environment, which wins: LEMON_KEY_<PROVIDER> (LEMON_KEY_KIMI, …),
// LEMON_IMAGE_KEY and LEMON_IMAGE_SERVER.
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_IMAGE_SERVER, type ImageModel } from "../agent/image-gen.js";
import {
  BUILT_IN_PROVIDERS,
  builtInProvider,
  checkDraft,
  maskKey,
  orderProviders,
  parseProviderModel,
  type ProviderModel,
  type ProviderRecord,
  type ResolvedProvider,
  type ApiType,
} from "../agent/providers.js";
import { EMPTY_SERVERS, parseServers } from "../mcp/settings.js";
import type { PersonServers } from "../agent/mcp-servers.js";
import { PRODUCT } from "../product.js";

export function home(): string {
  const dir = process.env.LEMON_HOME || join(homedir(), `.${PRODUCT.slug}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export const homePath = (...parts: string[]) => join(home(), ...parts);

/** Writes a file only its owner can read (keys and sign-ins are in plain text here). */
export function writePrivate(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {}
}

// ---- Providers and the image model --------------------------------------------------------------------
interface CustomProvider {
  id: string;
  name: string;
  apiType: ApiType;
  baseUrl: string;
  models: ProviderModel[];
  headers?: Record<string, string>;
  key?: string;
}

interface Config {
  /** Built-in providers' keys, by their ids. */
  keys: Record<string, string>;
  customs: CustomProvider[];
  images?: { baseUrl?: string; key?: string };
}

const configFile = () => homePath("config.json");

export function loadConfig(): Config {
  try {
    const raw = JSON.parse(readFileSync(configFile(), "utf8")) as Partial<Config>;
    return { keys: raw.keys ?? {}, customs: Array.isArray(raw.customs) ? raw.customs : [], ...(raw.images ? { images: raw.images } : {}) };
  } catch {
    return { keys: {}, customs: [] };
  }
}

export const saveConfig = (c: Config) => writePrivate(configFile(), JSON.stringify(c, null, 2));

const envKey = (id: string) => process.env[`LEMON_KEY_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`] || undefined;

function keyOf(c: Config, id: string): string | undefined {
  return envKey(id) ?? (builtInProvider(id) ? c.keys[id] : c.customs.find((p) => p.id === id)?.key) ?? undefined;
}

/** Every provider, the ones with a key first; keys only masked. */
export function listProviders(): ProviderRecord[] {
  const c = loadConfig();
  const masked = (id: string) => {
    const k = keyOf(c, id);
    return k ? { keyMasked: maskKey(k) } : {};
  };
  const customs: ProviderRecord[] = c.customs.map((p) => ({ id: p.id, name: p.name, apiType: p.apiType, baseUrl: p.baseUrl, models: p.models, ...(p.headers ? { headers: p.headers } : {}), ...masked(p.id) }));
  return orderProviders([...BUILT_IN_PROVIDERS.map((p) => ({ ...p, ...masked(p.id) })), ...customs]);
}

/** Saves (or with "" clears) a provider's key. */
export function setProviderKey(id: string, key: string): void {
  const c = loadConfig();
  if (builtInProvider(id)) {
    if (key) c.keys[id] = key;
    else delete c.keys[id];
  } else {
    const p = c.customs.find((x) => x.id === id);
    if (!p) throw new Error(`There is no provider "${id}". \`${PRODUCT.slug} providers\` lists them.`);
    if (key) p.key = key;
    else delete p.key;
  }
  saveConfig(c);
}

/** Adds (or, with its id, updates) a custom provider from a ProviderDraft's JSON. */
export function saveProvider(raw: unknown): ProviderRecord {
  const draft = checkDraft(raw);
  const c = loadConfig();
  let p = draft.id ? c.customs.find((x) => x.id === draft.id) : undefined;
  if (draft.id && !p) throw new Error(`There is no provider "${draft.id}".`);
  if (!p) c.customs.push((p = { id: randomUUID().slice(0, 8), name: draft.name, apiType: draft.apiType, baseUrl: draft.baseUrl, models: draft.models }));
  Object.assign(p, { name: draft.name, apiType: draft.apiType, baseUrl: draft.baseUrl, models: draft.models });
  if (draft.headers) p.headers = draft.headers;
  if (typeof draft.key === "string") p.key = draft.key.trim() || undefined;
  saveConfig(c);
  return listProviders().find((x) => x.id === p.id)!;
}

export function removeProvider(id: string): void {
  const c = loadConfig();
  c.customs = c.customs.filter((p) => p.id !== id);
  delete c.keys[id];
  saveConfig(c);
}

/** What an agent run needs for a "prov:provider:model" choice; throws with what's missing. */
export function resolveProviderModel(model: string): ResolvedProvider | undefined {
  const parsed = parseProviderModel(model);
  if (!parsed) return undefined;
  const c = loadConfig();
  const record = listProviders().find((p) => p.id === parsed.providerId);
  const found = record?.models.find((m) => m.id === parsed.modelId);
  if (!record || !found) throw new Error(`Unknown provider model "${model}". \`${PRODUCT.slug} models\` lists them.`);
  const apiKey = keyOf(c, record.id);
  return {
    name: record.name,
    apiType: record.apiType,
    baseUrl: record.baseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(record.headers ? { headers: record.headers } : {}),
    model: found.id,
    ...(found.maxTokens ? { maxTokens: found.maxTokens } : {}),
    ...(found.images ? { images: true } : {}),
  };
}

/** The image model scripts' Generate("ai", …) asks, or undefined when there is no key. */
export function imageModel(): ImageModel | undefined {
  const images = loadConfig().images;
  const apiKey = process.env.LEMON_IMAGE_KEY || images?.key;
  return apiKey ? { baseUrl: process.env.LEMON_IMAGE_SERVER || images?.baseUrl || DEFAULT_IMAGE_SERVER, apiKey } : undefined;
}

export function setImageModel(baseUrl: string | undefined, key: string | undefined): void {
  const c = loadConfig();
  c.images = { ...c.images, ...(baseUrl !== undefined ? { baseUrl } : {}), ...(key !== undefined ? { key } : {}) };
  if (!c.images.key) delete c.images.key;
  saveConfig(c);
}

// ---- MCP servers for the agents -------------------------------------------------------------------------
const mcpFile = () => homePath("mcp.json");

/** The servers' text, as written ({ "mcpServers": … }). */
export function serversText(): string {
  try {
    const saved = JSON.parse(readFileSync(mcpFile(), "utf8")) as { servers?: string };
    return saved.servers ?? EMPTY_SERVERS;
  } catch {
    return EMPTY_SERVERS;
  }
}

export function personServers(): PersonServers {
  try {
    return parseServers(serversText());
  } catch {
    return {};
  }
}

/** Saves the servers (checked first: throws, saving nothing, when they aren't right). */
export function setServers(servers: PersonServers): void {
  const text = JSON.stringify({ mcpServers: servers }, null, 2);
  parseServers(text);
  let saved: Record<string, unknown> = {};
  try {
    if (existsSync(mcpFile())) saved = JSON.parse(readFileSync(mcpFile(), "utf8")) as Record<string, unknown>;
  } catch {}
  writePrivate(mcpFile(), JSON.stringify({ ...saved, servers: text }, null, 2));
}
