import { answersAt, type Answers } from "./answers";
import { defaultProfile, type ProfileAt, type ProfileReader } from "./contract";
import { decideProfile, type Decision } from "./decision";
import type { ProfileRepository, StoredFact, StoredProfile } from "./repository";
import type { BusinessId } from "../tenancy/types";

/** What one read of the repository gives; decisions at any number of dates are made from it without another read. */
export interface ProfileState {
  stored: StoredProfile | null;
  facts: StoredFact[];
}

export async function loadProfileState(repository: ProfileRepository, businessId: BusinessId): Promise<ProfileState> {
  const [stored, facts] = await Promise.all([repository.findProfile(businessId), repository.listFacts(businessId)]);
  return { stored, facts };
}

export function answersFromState(state: ProfileState, date: string): Answers {
  const answers = answersAt(state.facts, date);
  if (!answers.legal_form && state.stored) answers.legal_form = state.stored.legalForm;
  return answers;
}

export function yearEndFromState(state: ProfileState): { month: number; day: number } {
  return state.stored?.yearEnd ?? defaultProfile().yearEnd;
}

export function decideFromState(state: ProfileState, date: string): Promise<Decision> {
  return decideProfile(answersFromState(state, date), date, yearEndFromState(state));
}

/** The real reader: the answers in force at the date, through the profile decision. No answers reads as the default S1 profile. */
export function createProfileReader(repository: ProfileRepository): ProfileReader {
  return {
    async profileAt(businessId, date): Promise<ProfileAt> {
      return (await decideFromState(await loadProfileState(repository, businessId), date)).profile;
    },
  };
}
