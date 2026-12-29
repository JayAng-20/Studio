import {
  createBLAKE3,
  createCRC32,
  createMD5,
  createSHA1,
  createSHA256,
  createSHA512,
  createXXHash128,
  type IHasher,
} from 'hash-wasm'

export const ALGOS = ['md5', 'sha1', 'sha256', 'sha512', 'crc32', 'blake3'] as const
export type Algo = (typeof ALGOS)[number]
export const ALGO_NAME: Record<Algo, string> = {
  md5: 'MD5',
  sha1: 'SHA‑1',
  sha256: 'SHA‑256',
  sha512: 'SHA‑512',
  crc32: 'CRC32',
  blake3: 'BLAKE3',
}
const make: Record<Algo, () => Promise<IHasher>> = {
  md5: createMD5,
  sha1: createSHA1,
  sha256: createSHA256,
  sha512: createSHA512,
  crc32: createCRC32,
  blake3: createBLAKE3,
}

const CHUNK = 4 * 1024 * 1024

async function feed(
  file: Blob,
  hs: IHasher[],
  signal?: AbortSignal,
  onBytes?: (n: number) => void,
) {
  for (let p = 0; p < file.size; p += CHUNK) {
    if (signal?.aborted) throw new DOMException('canceled', 'AbortError')
    const d = new Uint8Array(await file.slice(p, p + CHUNK).arrayBuffer())
    hs.forEach((h) => h.update(d))
    onBytes?.(d.length)
  }
}

/** 一次讀檔算出所有選取的雜湊 */
export async function hashFile(
  file: Blob,
  algos: Algo[],
  signal?: AbortSignal,
  onBytes?: (n: number) => void,
) {
  const hs = await Promise.all(algos.map((a) => make[a]()))
  hs.forEach((h) => h.init())
  await feed(file, hs, signal, onBytes)
  return Object.fromEntries(algos.map((a, i) => [a, hs[i].digest('hex')])) as Partial<
    Record<Algo, string>
  >
}

let quick: Promise<IHasher> | null = null
/** 比對用的快速內容雜湊（xxHash128） */
export async function contentHash(
  file: Blob,
  signal?: AbortSignal,
  onBytes?: (n: number) => void,
): Promise<string> {
  const h = await (quick ??= createXXHash128())
  h.init()
  await feed(file, [h], signal, onBytes)
  return h.digest('hex')
}
