export function normalizeAdmissionSlug(admissionNumber: string): string {
  const cleaned = admissionNumber.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (cleaned) return cleaned;
  return admissionNumber.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

/**
 * Default student portal password: all lowercase "kgn" + cleaned admission number
 * (e.g., admission no. "160" -> "kgn160", "TEMP-1" -> "kgntemp1").
 */
export function buildDefaultStudentPassword(admissionNumber: string): string {
  const slug = normalizeAdmissionSlug(admissionNumber);
  if (!slug) return '';
  return (slug.startsWith('kgn') ? slug : `kgn${slug}`).toLowerCase();
}

/**
 * Extracts clean lowercase alphanumeric name tokens from the student's full name.
 */
function getNameTokens(fullName: string): string[] {
  return fullName
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
    .filter(Boolean);
}

/**
 * Builds the primary student username candidate strictly in lowercase from the student's name only
 * (e.g., "DILSHAD ANSARI" -> "dilshad"; "MD ALISHAN" -> "mdalishan"; "" -> "").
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

  return base.slice(0, 40).toLowerCase();
}

/**
 * Deterministically picks a unique lowercase name-based username and registers it:
 * 1) First name only (e.g., "dilshad")
 * 2) Full name without spaces (e.g., "aaliyapraween") if first name is already taken
 * 3) Name + admission number only if full name is also taken
 */
export function pickUniqueStudentUsername(
  fullName: string,
  admissionNumber: string,
  takenLowerSet: Set<string>
): string {
  const words = getNameTokens(fullName);
  const firstCandidate = (
    buildStudentUsernameCandidate(fullName, admissionNumber) || 'student'
  ).toLowerCase();

  if (!takenLowerSet.has(firstCandidate)) {
    takenLowerSet.add(firstCandidate);
    return firstCandidate;
  }

  if (words.length > 1) {
    const fullJoined = words.join('').slice(0, 40).toLowerCase();
    if (fullJoined.length >= 3 && !takenLowerSet.has(fullJoined)) {
      takenLowerSet.add(fullJoined);
      return fullJoined;
    }
  }

  const admSlug = normalizeAdmissionSlug(admissionNumber);
  if (admSlug) {
    const maxBaseLen = Math.max(3, 40 - admSlug.length);
    const withAdm = `${firstCandidate.slice(0, maxBaseLen)}${admSlug}`.toLowerCase();
    if (!takenLowerSet.has(withAdm)) {
      takenLowerSet.add(withAdm);
      return withAdm;
    }
  }

  let seq = 2;
  while (seq < 10000) {
    const suffix = `_${seq}`;
    const candidate = `${firstCandidate.slice(0, Math.max(3, 40 - suffix.length))}${suffix}`.toLowerCase();
    if (!takenLowerSet.has(candidate)) {
      takenLowerSet.add(candidate);
      return candidate;
    }
    seq += 1;
  }

  const fallback = `student_${Date.now()}`.slice(0, 40).toLowerCase();
  takenLowerSet.add(fallback);
  return fallback;
}
