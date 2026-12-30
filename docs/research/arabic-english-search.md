# Arabic and English search: pg_trgm or PostgreSQL full-text?

Research · 30 December 2026 · Africa/Cairo · Issue #646 (map #631)

**Recommendation: for launch, keep app-side Arabic normalisation as the matching core, apply it identically to stored text and to queries, and match each query token against the normalised text. Do not add the Arabic Snowball configuration and do not enable `pg_trgm` at launch.** The gaps that matter are in the normalisation itself (tatweel, Extended Arabic-Indic digits, the article rule, and token matching), not in the choice of engine. Typo tolerance (`pg_trgm`) and stemming are separate, later decisions.

## How matching flows today, and where it should go

```mermaid
flowchart LR
  T[Stored name, description, SKU] --> NC[SQL normalizedText<br/>db search.ts:76-84]
  Q[Shopper query] --> NQ[JS normalizeArabic<br/>catalog-search-service index.ts:44-62]
  NC --> M{Whole-term LIKE today<br/>token AND recommended}
  NQ --> M
  M --> S[Score: exact, name, SKU, description, category]
```

Two copies of the normalisation exist (SQL for columns, JS for queries). They agree on the main letter rules today, but any future change must edit both. The recommendation is one function, used on both paths.

## Question and scope

- Launch surface: storefront and dashboard catalog search over bilingual product names, descriptions, SKUs and category names (`db/src/queries/catalog/search.ts:86-130`).
- Current engine: `LIKE` over normalised text, scored by field. `pg_trgm` is not enabled, and the file records that typo tolerance was deliberately left out (`search.ts:49-56`).
- Queries are short noun phrases, often mixed with Latin model names and SKUs.

## Options compared

| | Trigram (`pg_trgm`) plus app normalisation | Full-text, `simple` config, normalised text | Full-text, Snowball `arabic` config |
|---|---|---|---|
| Arabic-specific handling | None built in. Only non-alphanumerics are ignored [S3] | None. App normalisation required | Stemmer pre-step strips vocalisation and tatweel, maps Arabic-Indic digits, normalises hamza-on-alef [S5] |
| Stemming / affixes | No | No | Yes: suffix stripping, including a ة-suffix rule (noun step 2c2, length ≥ 4) [S5] |
| Typo tolerance | Yes, similarity threshold default 0.3 [S3] | No | No |
| Extra dependency | Extension and index; repo currently does not enable it | None | Dictionary and configuration wiring; no built-in Arabic configuration was found in the pages read (unverified) |
| Risk for this catalog | Fuzzy matches on short product codes | Little; behaviour is what the normalised text says | Conflation of distinct product words through affix stripping; unmeasured on real data |

**Why not the Arabic stemmer at launch.** Its pre-step does not map ة→ه or ى→ي, so app normalisation is still required. Its suffix rules can merge distinct words, and its output is harder to predict than the fixture list. Nothing in the catalog has yet shown a need for stemming.

**Why not `pg_trgm` at launch.** Typo tolerance is not in the launch fixtures, and the repo already decided against the extension. It can be added later without changing the normalisation.

**What would change this.** If ranking across long descriptions matters, test `simple` full-text over the normalised text first. Test the Arabic configuration only if the fixtures fail on affixes. If shoppers report typos, add `pg_trgm`.

## Normalisation rules to implement (one function, both sides)

1. Unicode NFKC, then case-fold Latin.
2. Remove tashkeel: U+064B–U+065F and U+0670. Current code does this.
3. Remove tatweel U+0640. **Current code does not.** Snowball and Lucene both do [S5][S6].
4. Map Arabic-Indic digits U+0660–U+0669 and Extended Arabic-Indic U+06F0–U+06F9 to ASCII 0–9. **Current code does not map Extended digits.** Snowball maps Arabic-Indic digits [S5].
5. Letters: آ أ إ ٱ → ا; ى → ي; ة → ه. These follow Lucene's `ArabicNormalizer` [S6]. ؤ → و and ئ → ي are the current repo's choice; Lucene does not map them. Keep them and list them as a decision.
6. Article rule: strip a leading ال from a token only when at least three letters remain. Current code strips it unconditionally, so `آلة` becomes `ه`, which matches almost any product containing ه (see fixtures A6 and M5). This threshold is a design choice that the fixtures test.
7. Matching: split the normalised query on whitespace and require every token to appear in the normalised product text. Current code matches the whole term, so `pilot قلم` fails against `قلم Pilot G2` (fixture M2).

## Fixture list (30 queries)

Expected results are the list the implementation must pass. "Today" and "Recommended" are results from a Python model of the two normalisations with substring matching. They are not PostgreSQL runs. The model is at `$TMPDIR` only and is not committed. Re-run every row against PostgreSQL before relying on it.

| ID | Category | Query | Must match (product text) | Today (model) | Recommended (model) | Recommended normalised query |
|---|---|---|---|---|---|---|
| A1 | alef | اقلام | أقلام رصاص HB | pass | pass | اقلام |
| A2 | alef | أقلام | اقلام تلوين 12 | pass | pass | اقلام |
| A3 | alef | إسفنج | اسفنج تنظيف | pass | pass | اسفنج |
| A4 | alef | أدوات | ادوات مكتبية | pass | pass | ادوات |
| A5 | alef | أوراق | اوراق A4 | pass | pass | اوراق |
| A6 | alef, article edge | آلة | آلة حاسبة علمية | pass, but over-matches (`ه`) | pass | اله |
| T1 | ta marbuta | مسطره | مسطرة 30 سم | pass | pass | مسطره |
| T2 | ta marbuta | مفكرة | مفكره A5 | pass | pass | مفكره |
| T3 | ta marbuta | حقيبه | حقيبة مدرسية | pass | pass | حقيبه |
| T4 | ta marbuta | ورقه | ورقة تصوير A4 | pass | pass | ورقه |
| T5 | ta marbuta | كراسه | كراسة رسم | pass | pass | كراسه |
| Y1 | ya / alef maksura | مدرسى | قلم مدرسي | pass | pass | مدرسي |
| Y2 | ya / alef maksura | ملونى | أقلام ملوني | pass | pass | ملوني |
| Y3 | hamza on ya | ميزر | مئزر مدرسي | pass | pass | ميزر |
| Y4 | hamza on waw | موشر | مؤشر ليزر | pass | pass | موشر |
| D1 | diacritics | قَلَم | قلم أزرق | pass | pass | قلم |
| D2 | diacritics | قلم | قَلَم رصاص | pass | pass | قلم |
| D3 | diacritics | كِتَاب | كتاب تمارين | pass | pass | كتاب |
| D4 | diacritics, shadda | مُلَوَّن | قلم ملون | pass | pass | ملون |
| D5 | tatweel | مـسطرة | مسطرة 30 سم | **fail** | pass | مسطره |
| N1 | Arabic-Indic digits | ٣٠ سم | مسطرة 30 سم | **fail** | pass | 30 سم |
| N2 | Arabic-Indic digits | 30 سم | مسطرة ٣٠ سم | **fail** | pass | 30 سم |
| N3 | Arabic-Indic digits | 2026 | دفتر ٢٠٢٦ | **fail** | pass | 2026 |
| N4 | Extended Arabic-Indic | ۳۰ | مسطرة 30 سم | **fail** | pass | 30 |
| N5 | mixed digits | A4-٥٠ | ورق a4-50 | **fail** | pass | a4-50 |
| M1 | mixed script | قلم pilot | قلم Pilot G2 | pass | pass | قلم pilot |
| M2 | mixed script, word order | pilot قلم | قلم Pilot G2 | **fail** | **fail** | pilot قلم |
| M3 | mixed script, case | PILOT | pilot g2 قلم | pass | pass | pilot |
| M4 | mixed script, SKU-like | ورق A4 | ورق A4 طباعة | pass | pass | ورق a4 |
| M5 | article edge | الة حاسبة | آلة حاسبة علمية | pass, but over-matches | pass | اله حاسبه |

Model result: today 23 of 30 pass (seven fail: D5, N1–N5, M2); recommended 29 of 30 pass. M2 needs the token-AND rule in step 7, which the model did not implement, so it remains a required fail until the implementation changes.

## Findings from the code

- **Digits are not normalised at all today.** Queries and products with Arabic-Indic or Extended digits never match their ASCII forms. The SQL regex `[ً-ٰٟ]` is U+064B–U+065F plus U+0670, so it does not touch the digits (checked against the file's code points).
- **Tatweel is kept.** `مـسطرة` does not match `مسطرة`.
- **The article rule over-matches.** `آلة` normalises to `ه` in both code paths, so it matches any product containing ه.
- **Whole-term matching.** `pilot قلم` does not match `قلم Pilot G2`.
- **Two implementations.** SQL `normalizedText` and JS `normalizeArabic` must change together.

## Primary-source facts used

| Claim | Source | Status |
|---|---|---|
| The `snowball` dictionary template accepts `arabic` as a language; most built-in dictionaries ship with stopword lists | [S1] | Verified in the PostgreSQL 19 docs (the `current` alias at fetch time) |
| The parser's notion of a letter comes from the database's `lc_ctype` | [S2] | Verified. The effect on tashkeel and tatweel is **unverified** |
| `pg_trgm` ignores non-alphanumerics, uses 3-character trigrams, default threshold 0.3, and provides GiST and GIN operator classes | [S3] | Verified |
| `unaccent` removes diacritics using rules; the bundled `unaccent.rules` file covers Latin-script characters | [S4] | Verified for the rules file read: 0 of 2,662 rule lines contain Arabic-block characters |
| Snowball Arabic pre-step: strips vocalisation and tatweel, maps Arabic-Indic digits, normalises hamza-on-alef; ة and ى are not mapped in that step; suffix stripping includes ة | [S5] | Verified in upstream `arabic.sbl`. PostgreSQL's compiled copy was **not** checked |
| Lucene Arabic normaliser: alef variants → ا, ى → ي, ة → ه, removes tatweel and tashkeel; does not map ؤ, ئ or digits | [S6] | Verified in upstream source |
| Trigram and full-text behaviour on Arabic text (word boundaries, tashkeel handling, similarity scores) | none | **Unverified.** No PostgreSQL server was available, so no SQL was run |

## Not checked

- **No database run.** No local PostgreSQL was available. All pass/fail results are a Python model of substring matching.
- **Commerce practices note.** The ticket cites `docs/refactor/commerce-practices.md`. It is not in the repository (`git ls-files` and the worktree). Its stemmer claims were not checked.
- **Search vendor.** The ticket asks for the vendor's language page. No vendor is named in the repository docs, so I did not check one. Lucene and Snowball were used instead.
- **Stemmer effect on real catalog.** Whether Arabic stemming merges distinct products needs a sample of real names.

## Sources

- [S1] PostgreSQL 19 documentation, Dictionaries, `https://www.postgresql.org/docs/current/textsearch-dictionaries.html` (accessed 2026-12-30)
- [S2] PostgreSQL 19 documentation, Parsers, `https://www.postgresql.org/docs/current/textsearch-parsers.html` (accessed 2026-12-30)
- [S3] PostgreSQL 19 documentation, `pg_trgm`, `https://www.postgresql.org/docs/current/pgtrgm.html` (accessed 2026-12-30)
- [S4] PostgreSQL 19 documentation, `unaccent`, `https://www.postgresql.org/docs/current/unaccent.html`; rules file `https://raw.githubusercontent.com/postgres/postgres/master/contrib/unaccent/unaccent.rules` (accessed 2026-12-30)
- [S5] Snowball, `algorithms/arabic.sbl`, `https://raw.githubusercontent.com/snowballstem/snowball/master/algorithms/arabic.sbl` (accessed 2026-12-30). Relevant lines: digit mapping at 62; `Normalize_pre` at 246–271; `Normalize_post` at 316–343; teh marbuta suffix at 437–439
- [S6] Apache Lucene, `ArabicNormalizer.java`, `https://raw.githubusercontent.com/apache/lucene/main/lucene/analysis/common/src/java/org/apache/lucene/analysis/ar/ArabicNormalizer.java` (accessed 2026-12-30)
- Repository: `db/src/queries/catalog/search.ts:49-56` (typo-tolerance decision), `:76-84` (`normalizedText`), `:86-130` (scored query); `packages/catalog/src/features/catalog-search-service/index.ts:44-62` (`normalizeArabic`), `:97` and `:199` (use)
