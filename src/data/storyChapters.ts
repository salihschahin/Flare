export interface StoryChapterCatalogEntry {
  id: string;
  name: string;
  aliases: string[];
  summary: string;
  maps: string[];
  wikiLink: string;
}

export const EFT_STORY_CHAPTERS: StoryChapterCatalogEntry[] = [
  {
    id: 'story-tour',
    name: 'Tour',
    aliases: ['the tour'],
    summary:
      'Introductory campaign chapter guiding you through Ground Zero, meeting the traders, exploring TerraGroup facilities, and reaching the port Terminal.',
    maps: ['Ground Zero', 'Streets of Tarkov', 'The Lab', 'Shoreline', 'Terminal'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Tour',
  },
  {
    id: 'story-falling-skies',
    name: 'Falling Skies',
    aliases: ['falling sky'],
    summary:
      'Investigate a crashed aircraft on Woods, recover flight recorders and encrypted transcripts, and make branching faction decisions.',
    maps: ['Woods', 'Customs', 'Shoreline'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Falling_Skies',
  },
  {
    id: 'story-batya',
    name: 'Batya',
    aliases: ['bogatyrs', 'batya chapter'],
    summary:
      'Investigate the special BEAR Bogatyr squad across outposts (Ryabina, Gnezdo, Carousel), collect squad items/tapes, and coordinate with Jaeger and Lightkeeper.',
    maps: ['Customs', 'Woods', 'Interchange', 'Shoreline', 'Reserve', 'Lighthouse'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Batya',
  },
  {
    id: 'story-the-ticket',
    name: 'The Ticket',
    aliases: ['ticket'],
    summary:
      'Primary endgame narrative chapter spanning multiple maps to gather evidence and decide your escape path.',
    maps: ['Customs', 'Streets of Tarkov', 'Shoreline', 'Lighthouse', 'The Lab', 'Terminal'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/The_Ticket',
  },
  {
    id: 'story-accidental-witness',
    name: 'Accidental Witness',
    aliases: ['witness'],
    summary:
      'Uncover a wider conspiracy starting from a debt collector victim and follow clues across the Norvinsk region.',
    maps: ['Customs', 'Streets of Tarkov', 'Reserve'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Accidental_Witness',
  },
  {
    id: 'story-blue-fire',
    name: 'Blue Fire',
    aliases: ['blue ice'],
    summary:
      'Investigate the massive EMP blast and TerraGroup experimental fuel catalyst projects across Tarkov.',
    maps: ['Interchange', 'Customs', 'The Lab', 'Streets of Tarkov'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Blue_Fire',
  },
  {
    id: 'story-boreas',
    name: 'Boreas',
    aliases: ['icebreaker'],
    summary:
      'Track a distress signal tied to the frozen icebreaker ship off the coast and uncover endgame extraction intel.',
    maps: ['Shoreline', 'Lighthouse', 'Terminal'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/Boreas',
  },
  {
    id: 'story-the-labyrinth',
    name: 'The Labyrinth',
    aliases: ['labyrinth'],
    summary:
      'Explore the deep underground TerraGroup facility hidden beneath the Shoreline Health Resort.',
    maps: ['Shoreline', 'The Labyrinth'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/The_Labyrinth',
  },
  {
    id: 'story-the-unheard',
    name: 'The Unheard',
    aliases: ['unheard'],
    summary:
      'Investigate a hidden shadow group linked to TerraGroup corporate apartments, encrypted data, and secret protocols.',
    maps: ['Streets of Tarkov', 'The Lab', 'Ground Zero'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/The_Unheard',
  },
  {
    id: 'story-they-are-already-here',
    name: 'They Are Already Here',
    aliases: ['the cultists', 'cultists'],
    summary:
      'Investigate the Cultist faction and the ARRS station network operating in the shadows of Tarkov.',
    maps: ['Woods', 'Customs', 'Shoreline', 'Lighthouse'],
    wikiLink: 'https://escapefromtarkov.fandom.com/wiki/They_Are_Already_Here',
  },
];

const STORY_STOPWORDS = new Set([
  'chapter',
  'story',
  'active',
  'completed',
  'complete',
  'failed',
  'main objectives',
  'optional objectives',
  'related items',
  'tasks',
  'side',
  'operational',
]);

function normStory(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bchapter\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function storyLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export interface StoryChapterNameMatch {
  chapterId: string;
  title: string;
  knownCatalogMatch: boolean;
  confidence: number;
}

/**
 * Matches an OCR-read Story Chapter title (e.g. "Tour", "Batya", "Falling Sk1es")
 * against the 10 EFT Story Chapters, or creates a clean custom chapter entry if
 * a newer chapter is scanned in a future EFT patch.
 */
export function matchStoryChapterName(rawTitle: string): StoryChapterNameMatch | null {
  const cleanedRaw = rawTitle
    .replace(/^\s*chapter\s*[:\-]?\s*/i, '')
    .replace(/[^a-zA-Z0-9\s'&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const norm = normStory(cleanedRaw);
  if (norm.length < 3 || STORY_STOPWORDS.has(norm)) return null;

  let best: StoryChapterCatalogEntry | null = null;
  let bestScore = 0;

  for (const ch of EFT_STORY_CHAPTERS) {
    const candidates = [ch.name, ...ch.aliases];
    for (const cand of candidates) {
      const cn = normStory(cand);
      if (!cn) continue;
      let score = 0;
      if (norm === cn) {
        score = 1.0;
      } else if (norm.startsWith(`${cn} `) && norm.length - cn.length <= 3) {
        // Trailing 1-2 char banner noise (e.g. "Batya a")
        score = 0.94;
      } else {
        // Common OCR digit-to-letter confusion cleanup (`1`->`i`/`l`, `0`->`o`, `5`->`s`)
        const normFixed = norm.replace(/1/g, 'i').replace(/0/g, 'o').replace(/5/g, 's');
        const dist = Math.min(storyLevenshtein(norm, cn), storyLevenshtein(normFixed, cn));
        const maxLen = Math.max(norm.length, cn.length);
        score = 1 - dist / maxLen;
      }
      if (score > bestScore) {
        bestScore = score;
        best = ch;
      }
    }
  }

  if (best && bestScore >= 0.72) {
    return {
      chapterId: best.id,
      title: best.name,
      knownCatalogMatch: true,
      confidence: Number(bestScore.toFixed(3)),
    };
  }

  // Fallback for brand-new Story Chapters not yet in the bundled list
  if (/[a-z]{3,}/i.test(cleanedRaw)) {
    const slug = norm.replace(/\s+/g, '-');
    return {
      chapterId: `story-custom-${slug}`,
      title: cleanedRaw,
      knownCatalogMatch: false,
      confidence: 0.75,
    };
  }

  return null;
}
