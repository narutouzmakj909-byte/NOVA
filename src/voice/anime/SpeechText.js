// Turns a chat reply into text that sounds right when read aloud: no markdown, URLs, code, emoji, emotion labels or stage directions.
// Words, numbers and punctuation are kept as they are (Somali and English alike).
const STAGE = 'giggles|laughs|smiles|sighs|blushes|winks|gasps|grins|nods|hums|chuckles|smirks|sniffles|pouts|waves';

export function cleanForSpeech(text) {
  let t = String(text == null ? '' : text);
  t = t.replace(/```[\s\S]*?(```|$)/g, ' ');                                   // code blocks are not read out
  t = t.replace(/`([^`]*)`/g, '$1');                                           // inline code keeps its words
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');                                 // images
  t = t.replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, '$1');                           // [label](url) -> label
  t = t.replace(/\bhttps?:\/\/\S+/gi, ' ').replace(/\bwww\.\S+/gi, ' ');       // bare links
  t = t.replace(/\[(?:emotion\s*:\s*)?(?:neutral|happy|excited|playful|caring|sad|worried|surprised|confused)\]/gi, ' ');   // labels some models add
  t = t.replace(new RegExp(`[(\\[]\\s*(?:${STAGE})\\s*[)\\]]`, 'gi'), ' ');   // (giggles) / [sighs]
  t = t.replace(new RegExp(`\\*\\s*(?:${STAGE})(?:\\s+\\p{L}+){0,3}\\s*\\*`, 'giu'), ' ');   // *giggles* / *smiles softly*
  t = t.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');                                  // headings
  t = t.replace(/^[ \t]*(?:[-*+•]|\d+[.)])[ \t]+/gm, '');                      // list markers
  t = t.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(?<![\p{L}\p{N}])([*_])(?!\s)(.+?)(?<!\s)\1(?![\p{L}\p{N}])/gu, '$2').replace(/~~(.+?)~~/g, '$1');
  t = t.replace(/[*_~`#>|]+/g, ' ');                                            // leftovers
  t = t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '');               // emoji
  // every line becomes its own sentence, so list items and short lines get a natural pause
  t = t.split(/\n+/).map(line => line.trim()).filter(Boolean).map(line => /[.!?…:;]$/.test(line) ? line : line + '.').join(' ');
  return t.replace(/\s{2,}/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
}
