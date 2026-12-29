/** 中日韓文字的共用判斷：猜編碼、修復亂碼 */

/** 文字看起來「像正常中日韓文字」的分數；越高越像 */
export function scoreText(text: string): number {
  let s = 0
  for (const c of text) {
    const cp = c.codePointAt(0)!
    if (cp === 0xfffd || (cp < 32 && c !== '\n' && c !== '\r' && c !== '\t')) s -= 6
    else if (cp < 128) continue
    else if (COMMON.has(c)) s += 4
    else if (cp >= 0x3040 && cp <= 0x30ff) s += 3
    else if (cp >= 0xac00 && cp <= 0xd7a3) s += 1.5
    else if (cp >= 0x4e00 && cp <= 0x9fff) s += 0.5
    else if ((cp >= 0x3000 && cp <= 0x303f) || (cp >= 0xff00 && cp <= 0xff60)) s += 1
    else s -= 2
  }
  return s
}

export const COMMON = new Set(
  '的一是不了在人有我他這這个個中大來来上國国到說说們们為为子和你地出道也時时年得就那要下以生會会自著着去之過过家學学對对可她里後后小麼么心多天而能好都然沒没日於于起還还發发成事只作當当想看文無无開开手十用主行方又如前所本見见經经頭头面公同三已老從从動动兩两長长知民樣样現现分將将外但身些與与高意進进把法此實实回二理美點点月明其種种聲声全工己話话儿兒者向情部正名定女問问力機机給给等幾几很業业最間间新什打便位因重被走電电四第門门相次東东政海口使教西再平真聽听世氣气信北少關关並并內内加化由卻却代軍军產产入先山五太水萬万市眼體体別别處处總总才場场師师書书比住員员九笑性通目華华報报立馬马命張张活難难神數数件安表原車车白應应路期叫死常提感金何更反合放做系計计或司利受光王果親亲界及今京務务制解各任至清物台象記记邊边共風风戰战干接它許许八特覺觉望直服毛林題题建南度統统色字請请交愛爱讓让認认算論论百吃義义科怎元社術术結结六功指思非流每青管夫連连遠远資资隊队跟帶带花快條条院變变聯联言權权往展該该領领傳传近留紅红治決决周保達达辦办運运武半候七必城父強强步完革深區区即求品士轉转量空甚眾众技輕轻程告江語语英基派滿满式李息寫写呢識识極极令黃黄德收臉脸錢钱黨党倒未持取設设始版雙双歷历越史商千片容研像找友孩站廣广改議议形委早房音火際际則则首單单據据導导影失拿網网香似斯專专石若兵弟誰谁校讀读志飛飞觀观爭争究包組组造落視视濟济喜離离雖虽壞坏圖图檔档案測测試试照作業表單會議紀錄客戶合約發票專題簡報',
)

type LegacyEncoding = 'big5' | 'gb18030' | 'shift_jis' | 'windows-1252'
const tables = new Map<LegacyEncoding, Map<string, number>>()

/** 瀏覽器只有解碼器：把所有雙位元組組合解一遍，反查出編碼表 */
function encodeTable(enc: LegacyEncoding): Map<string, number> {
  const cached = tables.get(enc)
  if (cached) return cached
  const map = new Map<string, number>()
  const d = new TextDecoder(enc)
  for (let b = 0; b < 256; b++) {
    const c = d.decode(Uint8Array.of(b))
    if (c.length === 1 && c !== '\ufffd' && !map.has(c)) map.set(c, b)
  }
  if (enc !== 'windows-1252')
    for (let hi = 0x81; hi <= 0xfe; hi++)
      for (let lo = 0x40; lo <= 0xfe; lo++) {
        const c = d.decode(Uint8Array.of(hi, lo))
        if ([...c].length === 1 && c !== '\ufffd' && !map.has(c)) map.set(c, (hi << 8) | lo)
      }
  tables.set(enc, map)
  return map
}

/** 以舊式編碼輸出；編不出來的字回報在 missing，並以 ? 取代 */
export function encodeLegacy(
  text: string,
  enc: LegacyEncoding,
): { bytes: Uint8Array<ArrayBuffer>; missing: string[] } {
  const map = encodeTable(enc)
  const out: number[] = []
  const missing = new Set<string>()
  for (const c of text) {
    const v = map.get(c)
    if (v === undefined) {
      missing.add(c)
      out.push(0x3f)
    } else if (v > 255) out.push(v >> 8, v & 255)
    else out.push(v)
  }
  return { bytes: new Uint8Array(out), missing: [...missing] }
}

export interface Repair {
  text: string
  /** 當初被誤讀成什麼、實際上是什麼 */
  wrong: LegacyEncoding
  actual: 'utf-8' | LegacyEncoding
  score: number
}

/** 反推亂碼：把文字用「誤讀的編碼」還原成位元組，再用正確編碼解開 */
export function repairMojibake(text: string): Repair[] {
  const base = scoreText(text)
  const out: Repair[] = []
  const pairs: Array<[LegacyEncoding, Repair['actual']]> = [
    ['windows-1252', 'utf-8'],
    ['windows-1252', 'big5'],
    ['windows-1252', 'gb18030'],
    ['windows-1252', 'shift_jis'],
    ['gb18030', 'utf-8'],
    ['big5', 'utf-8'],
    ['shift_jis', 'utf-8'],
    ['gb18030', 'big5'],
    ['big5', 'gb18030'],
  ]
  for (const [wrong, actual] of pairs) {
    const { bytes, missing } = encodeLegacy(text, wrong)
    if (missing.length > Math.max(2, [...text].length * 0.1)) continue
    const fixed = new TextDecoder(actual).decode(bytes)
    const score = scoreText(fixed)
    if (score > base + 3 && fixed !== text && !out.some((o) => o.text === fixed))
      out.push({ text: fixed, wrong, actual, score })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 4)
}
