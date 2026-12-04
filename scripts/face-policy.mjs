// A visual gender estimate is not a person's identity. Only a confident
// female estimate can enter celebrity matching; uncertain faces wait for review.
export const GENDER_CONFIDENCE = 0.8;

export function facePolicy(face) {
  const score = Number(face.genderScore);
  const confident = Number.isFinite(score) && score >= GENDER_CONFIDENCE;
  if (face.gender === 'male' && confident) return 'skip';
  if (face.gender === 'female' && confident) return 'match';
  return 'review';
}
