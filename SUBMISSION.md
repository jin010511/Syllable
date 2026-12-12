# Devpost submission — Silicon Valley Buildathon

**제출 완료 (2026-12-12 12:11 KST).** Devpost가 "Project submitted!"를 반환했고, 마감까지 계속 수정할 수
있다. 이 파일은 제출 당시 입력한 내용의 사본이자 이후 수정용 원본이다.

- **Devpost project:** https://devpost.com/software/syllable-oinbps
- **Edit submission:** https://devpost.com/submit-to/32060-silicon-valley-buildathon/manage/submissions/1346194-syllable/project-overview
- **Deadline:** 2026-12-16 13:45 KST (Dec 15, 11:45pm EST) · 심사 12-16~20 · **발표 2026-12-21**
- **Prize:** 1등 $500 현금 (2~10등은 상금 없음) · 참가자 582명
- **Entry:** Working solo · Open Ended · Students only, 법정 성년 이상, 전 세계

---

## Project name

**Syllable**

## Elevator pitch (173 chars)

Captions in time with the script you already wrote: drop a recording and your words, and it finds
the speech, times every word and returns a clean .srt. No upload, no model.

## Built with

`javascript`, `html5`, `api`

## "Try it out" link — 현재 값 (2026-12-12 갱신)

```
https://jin010511.github.io/Syllable/            ← 데모 페이지 (GitHub Pages, /docs)
https://github.com/jin010511/Syllable            ← 소스 저장소 (MIT)
```

두 링크 모두 Devpost에 등록·저장 완료했다. 처음에 걸려 있던 임시 주소
(`raw.githack.com/jin010511/Checkride/...`)는 제거했다.
> 저장소 생성은 사용자가 했고(GitHub 앱 권한에 저장소 생성이 없음), Pages는 브라우저에서
> Settings → Pages → Deploy from a branch → `main` / `/docs` 로 켰다. 첫 빌드까지 1~2분 걸렸다.

## Video demo link — 현재 비어 있음

요강상 영상은 필수가 아니다(요건은 "데모 또는 시각적 워크스루"). 영상은 준비돼 있다:

- 파일: `syllable-demo.mp4` (1920x1080, 102초, 무음+캡션, 20MB)
- 사용자가 유튜브에 **공개** 업로드하고 링크를 주면 이 칸에 넣는다.

## Image gallery — 7장 (업로드 완료)

`01-hero`, `02-speech-map`, `04-player`, `06-after-repair`, `03-captions`, `05-before-repair`, `07-method`
(`screenshots/` 폴더의 같은 이름 파일). 3:2 썸네일 후보는 `screenshots/thumbnail-3x2.png`
(Devpost 썸네일 편집기는 클릭해도 열리지 않아 첫 이미지가 대표로 걸려 있다 — 나중에 Overview의
"Edit thumbnail"에서 올리면 된다.)

## About the project (스토리 전문)

제출된 본문은 Devpost 페이지에 그대로 있다. 원본은 아래 순서로 구성했다:

1. **Inspiration** — 대본이 먼저 있고 타이밍만 없는 상황. 받아쓰기가 아니라 대본+음성 분업.
2. **What it does** — 5단계(VAD, 음절 비례 배치, 쉼표 스냅, 가독성+복구, 내보내기) + 기존 .srt 검사 모드.
3. **How I built it** — 프레임워크·의존성 없음, Web Audio 디코딩, 56개 테스트가 브라우저와 같은 파일을 QuickJS로 실행.
4. **Challenges** — 문장 경계는 음절 비례가 아니다(588ms→44ms), 자막을 쪼개도 읽기 속도는 그대로, 서버 없는 페이지 테스트.
5. **What I learned / What's next**.

## 요강 검증 결과 (제출 전 확인)

| 항목 | 확인한 내용 | 출처 |
| --- | --- | --- |
| 상금이 현금인가 | 1등 **$500 in cash** | 이벤트 페이지 Prizes |
| 1인 참가 | 제한 없음, "Working solo" 선택 | 참가 등록 폼 |
| 학생 자격 | Students only · 법정 성년 이상 · 기업 제외 | 이벤트 페이지 "Who can participate" |
| AI 사용 | 금지 조항 없음 | Rules |
| 온라인 제출만으로 심사 | 예 — 온라인·퍼블릭, 심사 12-16~20 | Rules "Judging and placements" |
| 빌드 기간 | 2026-11-08 ~ 12-15, 이 기간에 만든 원본이어야 함 | Rules "Eligibility and submissions" |
| 영상 필수 여부 | 필수 아님 (데모 또는 시각적 워크스루) | Requirements |

## 남은 작업

- [x] 사용자: GitHub에 **Syllable** 저장소 생성 (Public) — 2026-12-12
- [x] 나: 코드 푸시 + Pages 켜기 + Devpost 링크를 Pages/저장소 주소로 교체 — 2026-12-12
- [ ] 나: 임시 브랜치 `Checkride#syllable-preview` 삭제 (내용은 모두 Syllable 저장소로 옮겨짐)
- [ ] 사용자: `syllable-demo.mp4`를 유튜브에 공개 업로드 → 링크 전달
- [ ] 나: Devpost 영상 칸에 링크 입력 (마감 12-16 13:45 전까지)
- [ ] 2026-12-21 결과 확인 (devpost 결과 페이지 + 이메일)
