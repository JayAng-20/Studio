/** 繁簡轉換（OpenCC 詞庫，用到才載入） */
export type Chinese = 's2twp' | 's2t' | 'tw2sp' | 't2s'
export const CONVERTERS: Record<Chinese, { from: string; to: string }> = {
  s2twp: { from: 'cn', to: 'twp' },
  s2t: { from: 'cn', to: 'tw' },
  tw2sp: { from: 'twp', to: 'cn' },
  t2s: { from: 'tw', to: 'cn' },
}
export async function convertChinese(text: string, mode: Chinese): Promise<string> {
  const { Converter } = await import('opencc-js')
  return Converter(CONVERTERS[mode] as never)(text)
}
