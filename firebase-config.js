/**
 * Firebase 연동 설정 파일 (선택 사항)
 *
 * 1. 기본 상태에서는 별도 설정 없이도 '로컬 실시간 모드'로 바로 동작합니다.
 * 2. 실제 Firebase 프로젝트(Authentication, Firestore, Storage)에 연결하려면
 *    Firebase 콘솔 > 프로젝트 설정에서 발급받은 config 값을 아래에 입력하세요.
 */
window.FIREBASE_CONFIG = {
  apiKey: "여기에_API_KEY_입력",
  authDomain: "여기에_PROJECT_ID.firebaseapp.com",
  projectId: "여기에_PROJECT_ID_입력",
  storageBucket: "여기에_PROJECT_ID.appspot.com",
  messagingSenderId: "여기에_MESSAGING_SENDER_ID_입력",
  appId: "여기에_APP_ID_입력",
};
