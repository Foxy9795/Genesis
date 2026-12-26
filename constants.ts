import {MusicTrack} from './utils/helper';

/** Game configuration schema. */
export const CONFIG = {
  // --- Game ---
  title: {
    value: 'GENESIS: THE ENGINE OF CREATION',
    type: 'string',
    label: 'Game Title',
    group: 'Game',
  },
  baseCanvasWidth: {
    value: 1280,
    type: 'number',
    label: 'Base Canvas Width',
    group: 'Game',
  },
  baseCanvasHeight: {
    value: 720,
    type: 'number',
    label: 'Base Canvas Height',
    group: 'Game',
  },

  // --- Camera ---
  fov: {
    value: 45,
    type: 'number',
    label: 'Field of View',
    group: 'Camera',
    min: 30,
    max: 90,
    step: 5,
  },
  cameraX: {
    value: 0,
    type: 'number',
    label: 'Camera X',
    group: 'Camera',
  },
  cameraY: {
    value: 8,
    type: 'number',
    label: 'Camera Y',
    group: 'Camera',
  },
  cameraZ: {
    value: 26,
    type: 'number',
    label: 'Camera Z',
    group: 'Camera',
  },

  // --- Visuals & Theme ---
  backgroundColor: {
    value: '#03060f',
    type: 'color',
    label: 'Cosmic Void Color',
    group: 'Visuals',
  },
  primaryColor: {
    value: '#d4af37',
    type: 'color',
    label: 'Primary Gold Accent',
    group: 'Visuals',
  },
  fontFamily: {
    value: '"Cinzel", "Plus Jakarta Sans", system-ui, sans-serif',
    type: 'string',
    label: 'Font Family',
    group: 'Visuals',
  },
  ambientColor: {
    value: '#dbeafe',
    type: 'color',
    label: 'Ambient Light Color',
    group: 'Visuals',
  },
  ambientIntensity: {
    value: 1.85,
    type: 'number',
    label: 'Ambient Intensity',
    group: 'Visuals',
    min: 1.5,
    max: 5,
    step: 0.1,
  },
  sunColor: {
    value: '#fff7e6',
    type: 'color',
    label: 'Sun Color',
    group: 'Visuals',
  },
  sunIntensity: {
    value: 4.2,
    type: 'number',
    label: 'Sun Intensity',
    group: 'Visuals',
    min: 2.0,
    max: 10,
    step: 0.1,
  },
  hemiSkyColor: {
    value: '#93c5fd',
    type: 'color',
    label: 'Hemisphere Sky Color',
    group: 'Visuals',
  },
  hemiGroundColor: {
    value: '#5c4d3c',
    type: 'color',
    label: 'Hemisphere Ground Color',
    group: 'Visuals',
  },
  hemiIntensity: {
    value: 1.05,
    type: 'number',
    label: 'Hemisphere Intensity',
    group: 'Visuals',
    min: 0.2,
    max: 2,
    step: 0.05,
  },

  // --- Simulation & World ---
  planetRadius: {
    value: 10,
    type: 'number',
    label: 'Planetary Radius',
    group: 'World',
    min: 6,
    max: 16,
    step: 1,
  },
  mutationRate: {
    value: 0.14,
    type: 'number',
    label: 'Genetic Mutation Rate',
    group: 'Simulation',
    min: 0.02,
    max: 0.5,
    step: 0.02,
  },
  climateSensitivity: {
    value: 1.0,
    type: 'number',
    label: 'Climate Sensitivity',
    group: 'Simulation',
    min: 0.3,
    max: 2.0,
    step: 0.1,
  },
  maxOrganisms: {
    value: 72,
    type: 'number',
    label: 'Active Detail Organisms',
    group: 'Simulation',
    min: 24,
    max: 140,
    step: 8,
  },
  enablePostProcessing: {
    value: true,
    type: 'boolean',
    label: 'Atmospheric Bloom',
    group: 'Visuals',
  },

  // --- Physics ---
  gravity: {
    value: -9.81,
    type: 'number',
    label: 'Surface Gravity',
    group: 'Physics',
    min: -30,
    max: -1,
    step: 0.5,
  },

  // --- System ---
  targetFPS: {
    value: 60,
    type: 'number',
    label: 'Target FPS',
    group: 'System',
  },
  stepMs: {
    value: 1000 / 60,
    type: 'number',
    label: 'Step MS',
    group: 'System',
  },
  maxSubSteps: {
    value: 5,
    type: 'number',
    label: 'Max Sub Steps',
    group: 'System',
  },

  // --- Audio ---
  backgroundMusicUrl: {
    value:
      'https://storage.googleapis.com/assets-gen-playground/musiclibrary/stellar_drift.mp3',
    type: 'string',
    label: 'Background Music URL',
    group: 'Audio',
  },
  defaultMusicVolume: {
    value: 0.35,
    type: 'number',
    label: 'Default Music Volume',
    group: 'Audio',
    min: 0,
    max: 1,
    step: 0.05,
  },
  defaultSfxVolume: {
    value: 0.6,
    type: 'number',
    label: 'Default SFX Volume',
    group: 'Audio',
    min: 0,
    max: 1,
    step: 0.05,
  },
};

// Merge customized config values if present (injected by Playground)
const {playgroundConfig} = globalThis as {
  playgroundConfig?: Record<string, unknown>;
};
if (playgroundConfig) {
  for (const [key, value] of Object.entries(playgroundConfig)) {
    if (key in CONFIG) {
      Object.assign(CONFIG[key as keyof typeof CONFIG], {value});
    }
  }
}

/** Type helper for reading values in game code. */
export type ConfigKey = keyof typeof CONFIG;

/**
 * Gets a configuration value by key.
 * @param key The configuration key.
 * @return The configuration value.
 */
export function getConfig<K extends ConfigKey>(
  key: K,
): (typeof CONFIG)[K]['value'] {
  return CONFIG[key].value;
}

/** Optional presets for the game. */
export const PRESETS = {
  Earthlike: {oceanCoverage: 0.58, baseTempC: 15, atmosphereDensity: 1.0, mountainHeight: 1.0},
  OceanWorld: {oceanCoverage: 0.86, baseTempC: 19, atmosphereDensity: 1.2, mountainHeight: 0.7},
  DesertWorld: {oceanCoverage: 0.14, baseTempC: 34, atmosphereDensity: 0.75, mountainHeight: 1.1},
  FrozenWorld: {oceanCoverage: 0.5, baseTempC: -18, atmosphereDensity: 0.85, mountainHeight: 1.2},
  VolcanicWorld: {oceanCoverage: 0.22, baseTempC: 42, atmosphereDensity: 1.35, mountainHeight: 1.5},
};

/** Background music tracks available for the game to use. */
export const AVAILABLE_MUSIC_TRACKS: readonly MusicTrack[] = [
  {
    name: 'stellar_drift',
    url: 'https://storage.googleapis.com/assets-gen-playground/musiclibrary/stellar_drift.mp3',
    description: 'Spacious ambient synths and slow arpeggios for cosmic & planetary creation.',
  },
  {
    name: 'verdant_bloom',
    url: 'https://storage.googleapis.com/assets-gen-playground/musiclibrary/verdant_bloom.mp3',
    description: 'A relaxing, nature-inspired track with a calm and peaceful atmosphere.',
  },
  {
    name: 'heroes_journey',
    url: 'https://storage.googleapis.com/assets-gen-playground/musiclibrary/heroes_journey.mp3',
    description: 'Uplifting orchestral adventure for rising civilizations.',
  },
  {
    name: 'zen_garden',
    url: 'https://storage.googleapis.com/assets-gen-playground/musiclibrary/zen_garden.mp3',
    description: 'Tranquil meditative soundtrack for observer mode.',
  },
];
