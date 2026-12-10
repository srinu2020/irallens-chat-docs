# A place the AI was wrong, and how it was caught

**What happened:** The first draft of the retrieval query in
`backend/src/routes/chat.ts` ordered results by `c.embedding <=> $1` (pgvector
cosine *distance*, where lower = more similar) but then filtered with
`distance >= SIMILARITY_THRESHOLD` — treating the distance value as if it
were a similarity score (where higher = more similar). That's backwards:
`<=>` returns distance, not similarity, so the filter would have kept the
*least* relevant chunks above the threshold and silently dropped the best
matches, while still returning them sorted correctly (since the `ORDER BY`
was right) — meaning the sort order looked correct in a quick manual check,
and the bug only would have shown up as "it drops good matches as
irrelevant" or "it keeps bad matches as relevant" depending on where the
threshold landed, which is subtle to spot from output alone.

**How it was caught:** Before trusting the comparison operator, I checked the
pgvector documentation semantics (`<=>` = cosine distance, 0 = identical, 2 =
opposite) rather than assuming the AI's naming convention. Once confirmed,
the fix was to rename the variable to `MAX_DISTANCE` and flip the comparison
to `distance <= MAX_DISTANCE`, matching the actual semantics of the operator.
This is now reflected in `backend/src/routes/chat.ts`.

**Lesson applied elsewhere in the repo:** anywhere pgvector's `<=>` operator
is used, variable names and comments explicitly say "distance," and
thresholds are phrased as "below this distance" rather than "above this
similarity," to avoid the same class of mistake recurring.
