export enum BRANCH_NAME_ENUM {
  DEV = "dev",
  FIX = "dev-fix",
  PRO = "pro"
}

/**
 * VERSION
 *
 * A.B.C.D
 *
 * A: Main important changes
 * B: Important features
 * C: Feature and content changes
 * D: Bug fixes and minor content changes
 */
const CURRENT_VERSION_A: number = 0;
const CURRENT_VERSION_B: number = 1;
const CURRENT_VERSION_C: number = 3;
const CURRENT_VERSION_D: number = 0;

const BRANCH: BRANCH_NAME_ENUM = BRANCH_NAME_ENUM.DEV;

export const LAST_UPDATE_DATETIME = "16/12/2026 21:27:17 (UTC+01:00)";

export const BRANCH_NAME: BRANCH_NAME_ENUM = BRANCH as BRANCH_NAME_ENUM;
export const CURRENT_VERSION = `${CURRENT_VERSION_A}.${CURRENT_VERSION_B}` + (
  CURRENT_VERSION_D > 0 ? `.${CURRENT_VERSION_C}.${CURRENT_VERSION_D}` :
  CURRENT_VERSION_C > 0 ? `.${CURRENT_VERSION_C}` : ""
);

export const LOG =
  BRANCH_NAME !== BRANCH_NAME_ENUM.PRO ||
  (typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'));
