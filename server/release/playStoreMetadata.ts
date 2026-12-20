export interface PlayStoreReleaseMetadata {versionCode:number;versionName:string;changelog:string;previousVersionCode?:number;}
export interface ValidatedPlayStoreReleaseMetadata {versionCode:number;versionName:string;changelog:string;}
const VERSION_NAME=/^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const POLICY_PATTERNS=[/\\bguaranteed\\s+cure\\b/i,/\\bcure\\s+(?:all|every)\\s+(?:disease|condition)\\b/i,/\\bguaranteed\\s+(?:profit|returns|income)\\b/i,/\\b100%\\s+guaranteed\\b/i];
export function validatePlayStoreReleaseMetadata(input:PlayStoreReleaseMetadata):ValidatedPlayStoreReleaseMetadata {
  if(!input||!Number.isSafeInteger(input.versionCode)||input.versionCode<1||input.versionCode>2_100_000_000)throw new Error('PLAY_STORE_VERSION_CODE_INVALID');
  if(input.previousVersionCode!==undefined&&(!Number.isSafeInteger(input.previousVersionCode)||input.previousVersionCode<1||input.versionCode<=input.previousVersionCode))throw new Error('PLAY_STORE_VERSION_CODE_NOT_INCREASING');
  if(typeof input.versionName!=='string'||input.versionName.length>64||!VERSION_NAME.test(input.versionName))throw new Error('PLAY_STORE_VERSION_NAME_INVALID');
  if(typeof input.changelog!=='string')throw new Error('PLAY_STORE_CHANGELOG_INVALID');
  const changelog=input.changelog.trim();
  if(changelog.length<10||changelog.length>500||/<\\/?[a-z][^>]*>/i.test(changelog)||/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/.test(changelog))throw new Error('PLAY_STORE_CHANGELOG_INVALID');
  if(POLICY_PATTERNS.some(pattern=>pattern.test(changelog)))throw new Error('PLAY_STORE_CHANGELOG_POLICY_REVIEW');
  return {versionCode:input.versionCode,versionName:input.versionName,changelog};
}
