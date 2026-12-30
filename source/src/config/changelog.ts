import type { Lang } from '@/stores/settings'

/** 網頁版的更新內容（顯示在設定 → 關於） */
export const changelog: Array<{ version: string; date: string; items: Record<Lang, string[]> }> = [
  {
    version: '1.2.1',
    date: '2026-12-30',
    items: {
      'zh-TW': [
        '媒體播放器可以播放 AIFF、WMA、APE、ALAC 等瀏覽器不支援的音樂：自動轉成無損格式再播，音質不變',
      ],
      en: [
        'Media player now plays AIFF, WMA, APE, ALAC and other music browsers do not support, converting to lossless automatically',
      ],
    },
  },
  {
    version: '1.2.0',
    date: '2026-12-29',
    items: {
      'zh-TW': [
        '新工具「影片工具」：轉檔、剪輯、合併、分割與縮圖總覽，支援硬體加速',
        '新工具「音訊工具」：波形剪接、降噪、統一響度、批次轉檔、標籤與封面',
        '新工具「字幕工作台」：對著波形調時間，SRT、VTT、ASS、LRC 互轉，燒進影片',
        '新工具「文字工具」：繁簡轉換、亂碼修復、JSON／YAML／TOML／XML／CSV 互轉、比對、統計、朗讀',
        '新工具「壓縮與解壓縮」：打開 ZIP、7z、RAR 等格式，建立加密與分卷壓縮檔',
        '新工具「檔案工具」：批次改名、雜湊、重複檔案、資料夾比對、空間分析',
        '新工具「倒數日與專注」：每年重複的日子與番茄鐘',
        '媒體播放器：逐行歌詞、五種音樂視覺化、讀取 M4A 與 FLAC 的封面、支援 ASS 字幕與 LRC 歌詞',
      ],
      en: [
        'New Video tools: convert, edit, merge, split and contact sheets, with hardware acceleration',
        'New Audio tools: waveform editing, noise reduction, loudness matching, batch convert, tags and covers',
        'New Subtitle studio: time against the waveform, convert SRT, VTT, ASS and LRC, burn into video',
        'New Text tools: Chinese conversion, garbled-text repair, JSON/YAML/TOML/XML/CSV, compare, stats, speech',
        'New Archive: open ZIP, 7z, RAR and more, create encrypted and split archives',
        'New File tools: batch rename, hashes, duplicates, folder comparison, space analysis',
        'New Days & focus: recurring days and a Pomodoro timer',
        'Media player: synced lyrics, five music visualizers, M4A and FLAC covers, ASS subtitles and LRC lyrics',
      ],
    },
  },
  {
    version: '1.1.0',
    date: '2026-10-23',
    items: {
      'zh-TW': [
        '長圖拼接、PDF 轉 Word、OCR 文字辨識、PDF 加密、塗黑、比較與更多 PDF 工具',
        '新手導覽與本機伺服器模式',
        '文字轉 PDF 的字級上限提高到 20，主題切換動畫從按下的位置開始',
      ],
      en: [
        'Long image stitch, PDF to Word, OCR, PDF encryption, redaction, comparison and more PDF tools',
        'Guided tours and local server mode',
        'Text to PDF sizes up to 20 pt; theme animation starts where you press',
      ],
    },
  },
  {
    version: '1.0.0',
    date: '2026-10-03',
    items: {
      'zh-TW': ['第一版：播放器、螢幕錄影、GIF、圖片互轉、圖片工具、QR Code、PDF 工具與文字轉 PDF'],
      en: [
        'First version: player, screen recorder, GIF, image converter, image tools, QR Code, PDF tools and text to PDF',
      ],
    },
  },
]
