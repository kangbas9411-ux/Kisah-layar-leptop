export type NavTabId =
  | 'video'
  | 'teks'
  | 'galeri'
  | 'kirim'
  | 'pengaturan'
  | 'cerita'
  | 'kolase'
  | 'editor'
  | 'narasi'
  | 'subtitle'
  | 'pratinjau'
  | 'ekspor';

export type BackgroundMusicMood =
  | 'none'
  | 'sedih'
  | 'ceria'
  | 'epik'
  | 'tegang'
  | 'damai'
  | 'custom';

export type AspectRatio = '9:16' | '16:9' | '1:1';

export type SplitMode = 'paragraph' | 'sentence' | 'chars';

export type TransitionType = 'none' | 'fade' | 'zoom_in' | 'zoom_out';

export type MotionType =
  | 'auto'
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_horizontal'
  | 'pan_vertical'
  | 'diagonal'
  | 'cinematic'
  | 'none';

export type SubtitleAlign = 'left' | 'center' | 'right';

export type SubtitleFontFamily =
  | 'Plus Jakarta Sans, system-ui, sans-serif'
  | 'Georgia, serif'
  | 'Impact, Arial Black, sans-serif'
  | 'ui-monospace, SFMono-Regular, monospace';

export interface SubtitleStyle {
  xPercent: number; // 0 - 100 (center anchor horizontally)
  yPercent: number; // 0 - 100 (center anchor vertically)
  fontSize: number; // relative to 720 short side
  fontFamily: SubtitleFontFamily;
  textColor: string;
  bgColor: string;
  bgOpacity: number; // 0 - 1
  outlineColor: string;
  outlineWidth: number; // 0 - 10
  align: SubtitleAlign;
  boxWidthPercent: number; // 40 - 96
}

export interface SceneItem {
  id: string;
  order: number;
  narrationText: string;
  subtitleText: string;
  imageBlobId: string | null;
  imageName: string | null;
  imageScale: number; // 0.6 - 2.5
  imageOffsetX: number; // -50 to 50 (%)
  imageOffsetY: number; // -50 to 50 (%)
  imageFit: 'cover' | 'contain';
  motionType: MotionType;
  motionSpeed: number; // 0.5 - 2.5
  motionStartScale: number; // 0.9 - 1.8
  motionStartX: number; // -30 to 30 (%)
  motionStartY: number; // -30 to 30 (%)
  motionEndScale: number; // 0.9 - 1.8
  motionEndX: number; // -30 to 30 (%)
  motionEndY: number; // -30 to 30 (%)
  audioBlobId: string | null;
  audioName: string | null;
  audioDurationSec: number | null;
  audioVolume: number; // 0 - 1
  durationSec: number; // 1 - 60
  transition: TransitionType;
  transitionDurationSec: number; // 0.2 - 1.5
  subtitleStyleOverride?: Partial<SubtitleStyle>;
}

export type CollageCropMode = 'auto' | 'grid';

export type CollageBorderColorMode = 'auto' | 'white' | 'black' | 'custom';

export type CollageCellRatioPreset = 'auto' | '16:9' | '9:16' | '1:1' | '4:3' | '640x450' | 'custom';

export interface CollageGridConfig {
  rows: number;
  cols: number;
  outerMarginPx: number;
  gapPx: number;
  outerMarginX?: number;
  outerMarginY?: number;
  gapX?: number;
  gapY?: number;
  insetPx?: number;
  targetCellRatio?: CollageCellRatioPreset;
  targetCellWidth?: number;
  targetCellHeight?: number;
  lockOutputSize?: boolean;
}

export interface CollageCutRect {
  id: string;
  index: number;
  row: number;
  col: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CollageCategoryItem {
  id: string;
  name: string;
  collageBlobId: string | null;
  collageFileName: string | null;
  collageWidth: number | null;
  collageHeight: number | null;
  panelCount: number;
  createdAt: number;
}

export interface CutPanelItem {
  id: string;
  order: number;
  blobId: string;
  width: number;
  height: number;
  byteSize: number;
  assignedSceneId: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
}

export interface StorySplitConfig {
  mode: SplitMode;
  maxChars: number;
}

export interface VoicePreference {
  selectedPresetId?: string | null;
  customVoiceId?: string | null;
  voiceURI: string | null;
  voiceName: string | null;
  voiceLang: string | null;
  rate: number;
  pitch: number;
}

export interface CustomVoiceItem {
  id: string;
  name: string;
  format: 'WAV' | 'MP3' | 'AUDIO';
  blobId: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  estimatedPitchFactor: number;
  createdAt: number;
}

export interface StudioProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  rawStory: string;
  aiPrompt?: string;
  aiStylePreset?: string;
  splitConfig: StorySplitConfig;
  aspectRatio: AspectRatio;
  autoSubtitleEnabled?: boolean;
  backgroundMusicMood?: BackgroundMusicMood;
  backgroundMusicVolume?: number; // 0 - 1
  backgroundMusicBlobId?: string | null;
  backgroundMusicName?: string | null;
  collageBlobId: string | null;
  collageFileName: string | null;
  collageWidth: number | null;
  collageHeight: number | null;
  collageCropMode?: CollageCropMode;
  collageBorderColorMode?: CollageBorderColorMode;
  collageBorderHex?: string;
  collageStrictBorderOnly?: boolean;
  collageInsetPx?: number;
  collageSensitivity?: number;
  collageTargetCount?: number;
  collageGrid: CollageGridConfig;
  collageCutRects?: CollageCutRect[];
  collageCategories?: CollageCategoryItem[];
  cutPanels: CutPanelItem[];
  scenes: SceneItem[];
  customVoices?: CustomVoiceItem[];
  defaultSubtitleStyle: SubtitleStyle;
  voicePreference: VoicePreference;
}

export interface MediaBlobRecord {
  id: string;
  projectId: string;
  kind: 'collage' | 'panel' | 'scene_image' | 'scene_audio' | 'bg_music' | 'voice_sample';
  mimeType: string;
  name: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

export type ToastLevel = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: string;
  level: ToastLevel;
  title: string;
  detail?: string;
}

export type VideoResolution = '720p' | '1080p';

export interface ExportProgressState {
  active: boolean;
  label: string;
  percent: number;
  currentSceneIndex?: number;
  totalScenes?: number;
}

export interface ExportedVideoFile {
  id: string;
  fileName: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  blob: Blob;
  sizeBytes: number;
  durationSec: number;
  sceneNumber?: number;
}

export type SocialPlatformId = 'youtube' | 'youtube_shorts' | 'facebook';

export interface FacebookPageEntry {
  id: string;
  name: string;
}

export interface YouTubeAccountEntry {
  channelId: string;
  channelTitle: string;
}

export interface YouTubeAccountStatus {
  connected: boolean;
  clientId: string;
  clientSecret?: string;
  hasClientSecret?: boolean;
  oauthClientType?: 'desktop' | 'android';
  accessToken?: string;
  channelId: string;
  channelTitle: string;
  hasRefreshToken: boolean;
  savedLink?: string;
  accounts?: YouTubeAccountEntry[];
}

export interface SocialAccountStatus {
  youtube: YouTubeAccountStatus;
  youtube_shorts: YouTubeAccountStatus;
  facebook: {
    connected: boolean;
    pageId: string;
    pageName: string;
    accessToken?: string;
    hasAccessToken?: boolean;
    pages: FacebookPageEntry[];
    savedLink?: string;
  };
  appInfo?: {
    packageName: string;
    sha1: string;
  };
}

export interface SocialUploadHistoryItem {
  id: string;
  platform: SocialPlatformId;
  title: string;
  videoId: string;
  url: string;
  uploadedAt: number;
}
