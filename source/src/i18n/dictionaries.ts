import { zhTW } from './zh-TW'
import { en as enCore } from './en'
import * as player from '@/features/player/i18n'
import * as recorder from '@/features/recorder/i18n'
import * as gif from '@/features/gif/i18n'
import * as convert from '@/features/convert/i18n'
import * as tools from '@/features/tools/i18n'
import * as qr from '@/features/qr/i18n'
import * as pdf from '@/features/pdf/i18n'
import * as doc2pdf from '@/features/doc2pdf/i18n'
import * as stitch from '@/features/stitch/i18n'
import * as video from '@/features/video/i18n'
import * as files from '@/features/files/i18n'
import * as days from '@/features/days/i18n'
import * as audio from '@/features/audio/i18n'
import * as subtitle from '@/features/subtitle/i18n'
import * as text from '@/features/text/i18n'
import * as archive from '@/features/archive/i18n'
import type { DeepString } from './types'

export const zhDict = {
  ...zhTW,
  player: player.zh,
  recorder: recorder.zh,
  gif: gif.zh,
  convert: convert.zh,
  tools: tools.zh,
  qr: qr.zh,
  pdf: pdf.zh,
  doc2pdf: doc2pdf.zh,
  stitch: stitch.zh,
  video: video.zh,
  archive: archive.zh,
  text: text.zh,
  subtitle: subtitle.zh,
  audio: audio.zh,
  days: days.zh,
  files: files.zh,
}

export type Dict = DeepString<typeof zhDict>

export const enDict: Dict = {
  ...enCore,
  player: player.en,
  recorder: recorder.en,
  gif: gif.en,
  convert: convert.en,
  tools: tools.en,
  qr: qr.en,
  pdf: pdf.en,
  doc2pdf: doc2pdf.en,
  stitch: stitch.en,
  video: video.en,
  archive: archive.en,
  text: text.en,
  subtitle: subtitle.en,
  audio: audio.en,
  days: days.en,
  files: files.en,
}
