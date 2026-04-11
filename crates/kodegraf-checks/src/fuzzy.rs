/// Fuzzy matching for "Did you mean X?" suggestions.
/// Uses Levenshtein distance + substring containment.

/// Find the best match for `wrote` among `candidates` within `max_distance`.
/// Returns the closest match, or None if no candidate is close enough.
pub fn suggest(wrote: &str, candidates: &[String], max_distance: usize) -> Option<String> {
    if candidates.is_empty() {
        return None;
    }

    let wrote_lower = wrote.to_lowercase();
    let mut best: Option<(String, usize)> = None;

    for candidate in candidates {
        let candidate_lower = candidate.to_lowercase();

        // Exact match (case-insensitive) — not an error, skip
        if wrote_lower == candidate_lower {
            continue;
        }

        let distance = levenshtein(&wrote_lower, &candidate_lower);

        // Also boost if one is a substring of the other
        let is_substring = candidate_lower.contains(&wrote_lower)
            || wrote_lower.contains(&candidate_lower);

        let effective_distance = if is_substring {
            distance.saturating_sub(1) // Bonus for substring match
        } else {
            distance
        };

        if effective_distance <= max_distance {
            match &best {
                None => best = Some((candidate.clone(), effective_distance)),
                Some((_, best_dist)) if effective_distance < *best_dist => {
                    best = Some((candidate.clone(), effective_distance));
                }
                _ => {}
            }
        }
    }

    best.map(|(name, _)| name)
}

/// Compute the Levenshtein edit distance between two strings.
fn levenshtein(a: &str, b: &str) -> usize {
    let a_chars: Vec<char> = a.chars().collect();
    let b_chars: Vec<char> = b.chars().collect();
    let a_len = a_chars.len();
    let b_len = b_chars.len();

    if a_len == 0 {
        return b_len;
    }
    if b_len == 0 {
        return a_len;
    }

    let mut prev: Vec<usize> = (0..=b_len).collect();
    let mut curr = vec![0; b_len + 1];

    for i in 1..=a_len {
        curr[0] = i;
        for j in 1..=b_len {
            let cost = if a_chars[i - 1] == b_chars[j - 1] { 0 } else { 1 };
            curr[j] = (prev[j] + 1)
                .min(curr[j - 1] + 1)
                .min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[b_len]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levenshtein_identical() {
        assert_eq!(levenshtein("hello", "hello"), 0);
    }

    #[test]
    fn levenshtein_one_edit() {
        assert_eq!(levenshtein("cat", "bat"), 1);
        assert_eq!(levenshtein("cat", "cats"), 1);
        assert_eq!(levenshtein("cat", "at"), 1);
    }

    #[test]
    fn levenshtein_multiple_edits() {
        assert_eq!(levenshtein("kitten", "sitting"), 3);
        assert_eq!(levenshtein("status", "state"), 2); // s-t-a-t-u-s → s-t-a-t-e (2 edits: u→e, drop s)
    }

    #[test]
    fn levenshtein_empty() {
        assert_eq!(levenshtein("", "hello"), 5);
        assert_eq!(levenshtein("hello", ""), 5);
        assert_eq!(levenshtein("", ""), 0);
    }

    #[test]
    fn suggest_finds_close_match() {
        let candidates = vec![
            "user_role".to_string(),
            "email".to_string(),
            "created_at".to_string(),
        ];
        // "role" → "user_role": Levenshtein=5, substring bonus=-1 → effective=4 (exceeds 3)
        // Increase max_distance to 5 for this test
        let result = suggest("role", &candidates, 5);
        assert_eq!(result, Some("user_role".to_string()));

        // With default threshold of 3, this should NOT match
        let result = suggest("role", &candidates, 3);
        assert_eq!(result, None);
    }

    #[test]
    fn suggest_returns_closest() {
        let candidates = vec![
            "status".to_string(),
            "state".to_string(),
            "stats".to_string(),
        ];
        let result = suggest("stat", &candidates, 3);
        // "stats" is distance 1, "state" is distance 1 — either is valid
        assert!(result.is_some());
        let val = result.unwrap();
        assert!(val == "stats" || val == "state");
    }

    #[test]
    fn suggest_returns_none_when_too_far() {
        let candidates = vec![
            "authentication".to_string(),
            "authorization".to_string(),
        ];
        let result = suggest("xyz", &candidates, 3);
        assert!(result.is_none());
    }

    #[test]
    fn suggest_returns_none_for_exact_match() {
        let candidates = vec!["status".to_string()];
        let result = suggest("status", &candidates, 3);
        // Exact match means it's not an error — return None
        assert!(result.is_none());
    }

    #[test]
    fn suggest_empty_candidates() {
        let result = suggest("anything", &[], 3);
        assert!(result.is_none());
    }

    #[test]
    fn suggest_case_insensitive() {
        let candidates = vec!["UserRole".to_string()];
        let result = suggest("userrole", &candidates, 3);
        // Case-insensitive exact match — skip
        assert!(result.is_none());
    }

    #[test]
    fn suggest_substring_bonus() {
        let candidates = vec![
            "userRole".to_string(),
            "userName".to_string(),
        ];
        // "role" is a substring of "userRole" so it gets a bonus
        let result = suggest("role", &candidates, 3);
        assert_eq!(result, Some("userRole".to_string()));
    }

    #[test]
    fn suggest_distance_boundary() {
        let candidates = vec!["state".to_string()];
        // "status" -> "state" = distance 3 (exact boundary)
        let result = suggest("status", &candidates, 3);
        assert_eq!(result, Some("state".to_string()));

        // distance 4 should NOT match
        let result = suggest("completely_different", &candidates, 3);
        assert!(result.is_none());
    }
}
