function toTitleCaseToken(token: string): string {
  if (!token) return '';
  return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
}

export function normalizeAdmissionSlug(admissionNumber: string): string {
  const cleaned = admissionNumber.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (cleaned) return cleaned;
  return admissionNumber.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

/**
 * Default student portal password: "kgn" + cleaned admission number
 * (e.g., admission no. "160" -> "kgn160", "1" -> "kgn1").
 */
export function buildDefaultStudentPassword(admissionNumber: string): string {
  const slug = normalizeAdmissionSlug(admissionNumber);
  if (!slug) return '';
  return slug.startsWith('kgn') ? slug : `kgn${slug}`;
}

/**
 * Extracts clean alphabetic/alphanumeric name tokens from the student's full name.
 */
function getNameTokens(fullName: string): string[] {
  return fullName
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean)
    .map(toTitleCaseToken);
}

/**
 * Builds the primary student username candidate strictly from the student's name only
 * (e.g., "Dilshad Ansari" -> "Dilshad"; "MD ALISHAN" -> "MdAlishan"; "" -> "").
 */
export function buildStudentUsernameCandidate(
  fullName: string,
  admissionNumber = ''
): string {
  const words = getNameTokens(fullName);
  if (words.length === 0) {
    return '';
  }

  let base = words[0];
  let idx = 1;
  while (base.length < 3 && idx < words.length) {
    base += words[idx];
    idx += 1;
  }

  if (base.length < 3) {
    const admSlug = normalizeAdmissionSlug(admissionNumber);
    base = `${base}${admSlug || 'std'}`;
  }

  return base.slice(0, 40);
}

/**
 * Deterministically picks a unique name-based username (case-insensitive) and registers it:
 * 1) First name only (e.g., "Dilshad")
 * 2) Full name without spaces (e.g., "AaliyaPraween") if first name is already taken
 * 3) Name + admission number only if full name is also taken
 */
export function pickUniqueStudentUsername(
  fullName: string,
  admissionNumber: string,
  takenLowerSet: Set<string>
): string {
  const words = getNameTokens(fullName);
  const firstCandidate = buildStudentUsernameCandidate(fullName, admissionNumber) || 'student';

  if (!takenLowerSet.has(firstCandidate.toLowerCase())) {
    takenLowerSet.add(firstCandidate.toLowerCase());
    return firstCandidate;
  }

  if (words.length > 1) {
    const fullJoined = words.join('').slice(0, 40);
    if (fullJoined.length >= 3 && !takenLowerSet.has(fullJoined.toLowerCase())) {
      takenLowerSet.add(fullJoined.toLowerCase());
      return fullJoined;
    }
  }

  const admSlug = normalizeAdmissionSlug(admissionNumber);
  if (admSlug) {
    const maxBaseLen = Math.max(3, 40 - admSlug.length);
    const withAdm = `${firstCandidate.slice(0, maxBaseLen)}${admSlug}`;
    if (!takenLowerSet.has(withAdm.toLowerCase())) {
      takenLowerSet.add(withAdm.toLowerCase());
      return withAdm;
    }
  }

  let seq = 2;
  while (seq < 10000) {
    const suffix = `_${seq}`;
    const candidate = `${firstCandidate.slice(0, Math.max(3, 40 - suffix.length))}${suffix}`;
    if (!takenLowerSet.has(candidate.toLowerCase())) {
      takenLowerSet.add(candidate.toLowerCase());
      return candidate;
    }
    seq += 1;
  }

  const fallback = `student_${Date.now()}`.slice(0, 40);
  takenLowerSet.add(fallback.toLowerCase());
  return fallback;
}
