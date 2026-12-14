// The four onboarding stages, in order. Used by the server (stage machine) and the React app (labels).
export const STAGES = ['PARENT_FORM_PENDING', 'APP_INSTALL_PENDING', 'IN_APP_ONBOARDING', 'ACTIVE'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  PARENT_FORM_PENDING: 'Waiting for parent form',
  APP_INSTALL_PENDING: 'Waiting for app login',
  IN_APP_ONBOARDING: 'In-app onboarding',
  ACTIVE: 'Active',
};
