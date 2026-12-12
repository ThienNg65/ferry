# Đặc tả Tính năng Mời Đánh giá Trong App & Quy trình Phản hồi Microsoft Store

**Trạng thái:** Spec thiết kế (chưa triển khai code)  
**Đối tượng áp dụng:** Mọi bản build Windows (`process.platform === 'win32'`, bao gồm Microsoft Store MSIX, NSIS Installer, WinGet và Portable ZIP). Tắt trên macOS và Linux.  
**Microsoft Store Product ID:** `9PJPWK568P53`  
**Store URIs:**
- Primary: `ms-windows-store://review/?ProductId=9PJPWK568P53`
- Web Fallback: `https://apps.microsoft.com/detail/9PJPWK568P53`
- Issue Tracker / Support: `PUBLIC_ISSUE_TRACKER_URL` (`https://github.com/ThienNg65/ferry-release/issues/new`, tích hợp sẵn trong trình soạn ẩn danh của Companion)

---

## 1. Mục tiêu & Nguyên tắc Thiết kế

1. **Mời đúng khoảnh khắc hài lòng:** Chỉ kích hoạt lời mời đánh giá ngay sau khi người dùng hoàn tất một thao tác hữu ích rõ rệt (kết nối SSH thành công, truyền file SFTP mượt, hoặc theo dõi server ổn định), không hỏi ngẫu nhiên khi vừa mở app.
2. **Bảo vệ trải nghiệm & điểm đánh giá khi có sự cố:** Nếu ứng dụng vừa gặp lỗi kết nối, treo/mất kết nối sidecar hoặc thao tác thất bại, tuyệt đối không xin đánh giá trong suốt phiên hiện tại và tối thiểu 24 giờ tiếp theo. Ưu tiên xử lý lỗi kỹ thuật trước.
3. **Tắt nhẹ nhàng, tôn trọng người dùng:** Dùng floating card không chặn thao tác (non-blocking), không cướp keyboard focus khỏi Terminal hoặc File Pane, có sẵn nút đóng `×`, `Later` (hoãn 14 ngày) và `Don't ask again` (tắt vĩnh viễn).
4. **Minh bạch, không AI slop, không review-gating:** Prompt 1 bước hiển thị đồng thời `Rate on Microsoft Store` và `Report an issue` (lối thoát hỗ trợ kỹ thuật), giữ ngôn ngữ trực diện, gọn, đúng hệ thống giao diện Ambient Inset Workbench của Ferry.
5. **Khép vòng phản hồi trên Store:** Kết hợp quy trình theo dõi và trả lời review định kỳ trên Microsoft Store Partner Center để cảm ơn góp ý và hỗ trợ kỹ thuật kịp thời.

---

## 2. Mô hình Trạng thái & Lưu trữ (State & Persistence)

### 2.1 Dữ liệu bền vững (`uiPref` -> `AppSettingsStore`)

Tái sử dụng cơ chế `readStored` / `writeStored` trong `src/renderer/src/utils/uiPref.ts` với khóa `ferry:ui:reviewPrompt`. Dữ liệu tự động lưu vào `localStorage`, đồng bộ qua `INVOKE_CHANNELS.settingsSetUiPref` xuống `AppSettingsStore` (`app-settings.json`), và tự động bị xóa sạch khi người dùng chạy `deleteAllLocalData` trong `settings.store.ts`.

Giới hạn chuỗi JSON phải nằm gọn trong `MAX_UI_PREF_LENGTH` (`4096` bytes):

```ts
export type ReviewPromptStatus = 'eligible' | 'snoozed' | 'rated' | 'opted_out'

export interface PersistedReviewPromptState {
  version: 1
  status: ReviewPromptStatus
  distinctLaunchDays: string[] // YYYY-MM-DD (local date), cap 10 entries gần nhất
  sshSuccessCount: number
  transferSuccessCount: number
  stableMonitorCount: number
  snoozedUntil: string | null // ISO-8601 timestamp (+14 ngày khi chọn Later)
  lastErrorAt: string | null // ISO-8601 timestamp của lần lỗi kỹ thuật gần nhất
  lastPromptedAt: string | null // ISO-8601 timestamp lần hiển thị gần nhất
}
```

### 2.2 Trạng thái phiên làm việc (In-memory Runtime State)

Quản lý trong store/composable mới (ví dụ `useReviewPromptStore` hoặc `useReviewPrompt`), reset về mặc định mỗi lần khởi động app:

- `hadErrorThisSession: boolean` (mặc định `false`; chuyển sang `true` ngay khi có bất kỳ lỗi kỹ thuật nào trong phiên và giữ nguyên tới khi thoát app).
- `shownThisSession: boolean` (mặc định `false`; mỗi lần mở app chỉ hiển thị tối đa 1 lần).
- `visible: boolean` (card đang hiển thị trên UI).
- `triggerReason: 'ssh_connect' | 'sftp_transfer' | 'server_monitor' | null`.
- `pendingTriggerTimer: ReturnType<typeof setTimeout> | null` (delay ngắn sau thao tác thành công; bị hủy ngay nếu có lỗi phát sinh trước khi card kịp hiện).

---

## 3. Quy tắc Kích hoạt (Happy-Moment Triggers)

### 3.1 Điều kiện nền (Eligibility Gate)

Lời mời chỉ được xem xét kích hoạt khi **tất cả** điều kiện sau đều đúng:

1. **Nền tảng:** Đang chạy trên Windows (cả Store MSIX lẫn NSIS/Portable/WinGet).
2. **Trạng thái người dùng:** `status === 'eligible'`, hoặc `status === 'snoozed'` với `Date.now() >= Date.parse(snoozedUntil)`.
3. **Chưa hiển thị trong phiên:** `shownThisSession === false`.
4. **Độ chín sử dụng đa phiên:** `distinctLaunchDays.length >= 2` (đã mở app ở ít nhất 2 ngày khác nhau).
5. **Đã trải nghiệm giá trị cốt lõi:** `sshSuccessCount >= 3 || transferSuccessCount >= 5 || stableMonitorCount >= 1`.
6. **Sạch lỗi (Error Cooldown):** `hadErrorThisSession === false` VÀ (`lastErrorAt === null` hoặc `Date.now() - Date.parse(lastErrorAt) >= 24 * 60 * 60 * 1000`).

### 3.2 Ba điểm kích hoạt tức thì (Immediate Trigger Moments)

Khi điều kiện nền đã đạt, lời mời chỉ bật lên ngay sau một trong 3 khoảnh khắc hoàn tất hữu ích dưới đây (kèm debounce trễ `1000ms` để người dùng kịp quan sát kết quả công việc trước):

| Tín hiệu hài lòng | Nguồn sự kiện trong codebase | Điều kiện ghi nhận thành công |
| :--- | :--- | :--- |
| **1. Kết nối SSH thành công** | `sessions.store.ts` + `remoteFs.store.ts` | Tab chuyển sang `status === 'connected'` và lần tải danh sách thư mục đầu tiên hoàn tất không lỗi, không vướng prompt host-key hay 2FA còn treo. Tăng `sshSuccessCount`. |
| **2. Truyền file SFTP mượt** | `transferQueue.store.ts` (`emitBatchSummary`) | Một batch truyền file kết thúc (`SETTLE_BLOCKING_STATES` rỗng) với `done.length > 0` và `failed.length === 0`. Tăng `transferSuccessCount` (theo batch hoặc số item thành công). |
| **3. Theo dõi server ổn định** | `monitor.store.ts` | Session đang bật monitor (`status === 'started'`) nhận liên tục từ 15 mẫu `monitorSample` hợp lệ trở lên (hoặc duy trì ổn định tối thiểu 30 giây không gián đoạn/lỗi) khi người dùng đang xem dock `monitor`. Tăng `stableMonitorCount`. |

---

## 4. Quy tắc Chặn Lỗi & Tránh Làm Phiền (Error Cooldown & Suppression)

### 4.1 Ghi nhận lỗi kỹ thuật (`recordTechnicalError`)

Khi xảy ra bất kỳ lỗi nào dưới đây:
- Gán `hadErrorThisSession = true` và lưu `lastErrorAt = new Date().toISOString()` vào `ferry:ui:reviewPrompt`.
- Nếu `pendingTriggerTimer` đang chờ hiện, hủy timer ngay lập tức.
- Nếu prompt đang hiển thị mà chưa được người dùng tương tác, ẩn prompt lặng lẽ để nhường chỗ xử lý lỗi.

**Danh sách nguồn lỗi kích hoạt cooldown (suốt phiên hiện tại + tối thiểu 24 giờ):**
- `sessions.store.ts`: `status === 'error'`, mã lỗi `SSH_CONNECT`, `SSH_TIMEOUT`, `AUTH`, `PROXY_CONNECT`, `HOST_KEY_MISMATCH`, hoặc ngắt kết nối bất ngờ.
- `EVENT_CHANNELS.sidecarDisconnected`: sidecar bị treo, crash hoặc ngắt kết nối đột ngột.
- `transferQueue.store.ts`: có item chuyển sang `state === 'error'` trong batch hoặc đơn lẻ.
- `operations.store.ts`: thao tác dài hạn (`extract`, `compress`, `delete`, `edit-download`, `edit-reupload`, `sync`) kết thúc ở `state === 'error'`.
- `monitor.store.ts`: `status === 'error'`.
- `useNotify.ts`: các cuộc gọi `notify.error(...)` không phải lỗi nhập liệu nhẹ (`!opts.transient`).

### 4.2 Tạm hoãn theo ngữ cảnh UI (Non-destructive Suppression Guards)

Nếu điều kiện nền đã đạt nhưng giao diện đang bận, **không** kích hoạt vào lúc này (nhưng không đánh dấu lỗi, giữ cơ hội cho khoảnh khắc sạch kế tiếp trong phiên hoặc phiên sau):

- Chưa chấp nhận điều khoản (`needsLegalConsent === true`) hoặc đang mở `LayoutPickerDialog`.
- Có bất kỳ dialog/menu/popover nào đang mở: `[role="dialog"]:not([data-state="closed"])`, `[role="menu"]:not([data-state="closed"])`, `[data-reka-popper-content-wrapper]`, `ConnectionModals` (host-key / 2FA), `CommandPalette`, `SettingsDialog`.
- Người dùng đang kéo thay đổi kích thước panel (`document.documentElement.dataset.resizing` đang bật).
- Người dùng vừa gõ phím trong `TerminalView` trong vòng `3000ms` gần nhất (tránh làm xao nhãng khi đang chạy lệnh SSH).

---

## 5. Thiết kế UI/UX (Tuân thủ `DESIGN.md`, Modern Web Guidance & Taste Skill)

### 5.1 Vị trí & Hình thức hiển thị

- **Kiểu component:** Non-blocking Floating Prompt Card trên Layer 2 (tuyệt đối không dùng `UModal` chặn màn hình).
- **Vị trí:** Neo ở góc dưới-phải workspace trên Desktop/Tablet (cách cạnh phải `12px`, nằm ngay phía trên `BottomStatusBar` và không che vùng nhập liệu chính; nếu dock dưới đang mở, đẩy nhẹ lên trên thanh dock hoặc đặt ở góc trên-phải `top-12 right-3` cùng vùng toast trong `App.vue` để không đè `TerminalView`). Trên Compact (`< 768px`), neo gọn phía trên `MobileBottomNav`.
- **Kích thước:** `w-full max-w-[360px]` (`min-w-0`), chiếm dưới 10% diện tích viewport, không làm dịch chuyển layout các panel Layer 1.

### 5.2 Tokens, Typography & Motion

- **Surface (`docs/design-system/02-styling-and-tokens.md`):** Dùng lớp `.ferry-overlay` (`--ferry-overlay-bg`, `--ferry-overlay-border`, `--ferry-overlay-shadow`, `--ferry-overlay-blur`: `blur(16px) saturate(140%)`). Tự động chuyển sang nền đặc và tắt blur khi bật `Reduce transparency` hoặc OS bật `prefers-reduced-transparency: reduce`.
- **Concentric Radius (`DESIGN.md` Golden Rule #4):** Card dùng `--ferry-radius-panel` (`12px`), các nút bên trong dùng `--ferry-radius-control` (`8px`), padding card `12px` (`--ferry-panel-pad-dense`) hoặc `16px` (`--ferry-panel-pad-spacious`).
- **Typography (`03-typography-system.md`):**
  - Font `Noto Sans Variable`, sentence case.
  - Tiêu đề: `14px`, weight `600`, `text-highlighted`.
  - Mô tả: `12px` hoặc `13px`, weight `400`, `text-toned`, `line-height: 1.5`, giới hạn 1-2 dòng gọn.
  - Không dùng icon sao nhấp nháy, confetti, emoji cầu xin hay gradient lòe loẹt (tránh AI slop). Chỉ dùng 1 icon Lucide tĩnh (`i-lucide-star` hoặc `FerryLogo` `size="18"`) với màu `text-primary` tiết chế.
- **Motion (`docs/motion-system.md`):**
  - Vào: `170ms` (`--ferry-motion-standard`) với `--ferry-motion-ease-emphasized`, dịch chuyển nhẹ `translate3d(0, 8px, 0) scale(0.985)` -> `translate3d(0, 0, 0) scale(1)`.
  - Ra: `140ms` (`--ferry-motion-exit`) với `--ferry-motion-ease-exit`, gắn `pointer-events: none` khi rời để không chặn click bên dưới.
  - Zero overshoot (`bounce: 0`). Nếu `prefers-reduced-motion: reduce`, chỉ dùng fade opacity tức thì (`100ms` hoặc `0ms`).
  - Các nút dùng `.ferry-pressable` (`scale(0.975)` khi `:active` trong `100ms`).

### 5.3 Modern Web Guidance & Accessibility

1. **Không cướp focus:** Khi card xuất hiện, không tự gọi `.focus()` vào card để tránh ngắt dòng gõ ở `TerminalView` hoặc điều hướng bàn phím ở `FileList`.
2. **Container & Live announcement:** Bọc card trong một landmark/region cố định (`role="region" aria-label="Notifications"` hoặc gắn cạnh toast region) và thông báo qua cơ chế `announce()` hiện có trong `useNotify.ts` (`document.ariaNotify` fallback `#ferry-notify-live`), chỉ đọc nội dung tiêu đề + mô tả kèm hậu tố `"Actions available"`, không đọc tên từng nút.
3. **Không light-dismiss vô tình:** Không đóng khi người dùng click ra ngoài vùng khác trên màn hình. Giữ hiển thị ổn định cho tới khi người dùng chọn hành động, bấm nút đóng `×`, hoặc bấm `Esc` khi focus đang nằm bên trong card.
4. **Hoàn trả focus khi đóng:** Nếu focus đang nằm trên một nút bên trong card lúc người dùng bấm `×` / `Later` / `Don't ask again`, trả focus về phần tử được focus trước đó (nếu còn trong DOM) để người dùng bàn phím không bị kẹt ở `document.body`.
5. **Action Parity (tính khả dụng vĩnh viễn):** Theo nguyên tắc không đặt thao tác chỉ tồn tại trong toast, cả `Rate on Microsoft Store` và `Report an issue` phải luôn truy cập được bất cứ lúc nào từ **Settings > Updates & About** và **Command Palette (`Ctrl/Cmd+K`)**.
6. **Zoom & Reflow:** Đảm bảo layout card dùng `flex-wrap` cho hàng nút hành động để không tràn ngang ở zoom `200%` hoặc chiều rộng tối thiểu `380px`.

### 5.4 Nội dung & Hành động (Copy & Actions)

Ngôn ngữ giao diện tuân thủ chuẩn tiếng Anh của Ferry, súc tích và không dùng dấu chấm lửng/gạch ngang trang trí kiểu AI:

- **Title:** `Finding Ferry useful?`
- **Body (chọn 1 câu theo ngữ cảnh hoặc bản chung ngắn gọn):**
  - Chung: `A quick rating on the Microsoft Store helps other Windows developers discover Ferry, or let us know if something needs fixing.`
- **Nút hành động:**
  1. **Primary (`color="primary"`, `variant="solid"`, `size="xs"`):** `Rate on Microsoft Store`
     - Hành vi: Gọi `openMicrosoftStoreReview()`, đặt `status = 'rated'`, đóng card.
  2. **Secondary (`color="neutral"`, `variant="outline"`, `size="xs"`):** `Report an issue`
     - Hành vi: Mở giao diện báo lỗi sẵn có của Ferry (`companion.open('report', 'feedback')` hoặc `openExternal(PUBLIC_ISSUE_TRACKER_URL)`), đặt `status = 'snoozed'` với `snoozedUntil = +14 ngày`, đóng card.
  3. **Quiet dismiss row (`variant="ghost"`, `color="neutral"`, `size="xs"`):**
     - `Later` (và nút `×` góc trên-phải): đặt `status = 'snoozed'`, `snoozedUntil = +14 ngày`, đóng card.
     - `Don't ask again`: đặt `status = 'opted_out'`, đóng card vĩnh viễn.

---

## 6. Tích hợp Kỹ thuật trong Codebase Ferry

### 6.1 Mở liên kết Microsoft Store an toàn (`neutralinoApi.ts`)

Hiện tại `openExternal(url)` trong `src/renderer/src/bridge/neutralinoApi.ts` chỉ cho phép `parsed.protocol === 'https:'`. Do đó cần giữ nguyên rule strict cho `openExternal`, và bổ sung một hàm riêng chỉ chấp nhận URI đã allowlist cứng:

```ts
export const MICROSOFT_STORE_REVIEW_URI = 'ms-windows-store://review/?ProductId=9PJPWK568P53'
export const MICROSOFT_STORE_WEB_URL = 'https://apps.microsoft.com/detail/9PJPWK568P53'
```

Luồng thực thi `openMicrosoftStoreReview()`:
1. Nếu `isNeutralinoRuntime()` là `true`: gọi `await nlOs.open(MICROSOFT_STORE_REVIEW_URI)` (quyền `os.open` đã được cấp trong `neutralino.config.json`).
2. Nếu `nlOs.open` ném lỗi hoặc không chạy trong Neutralino runtime: fallback sang `await openExternal(MICROSOFT_STORE_WEB_URL)`.

### 6.2 Điểm nối theo dõi sự kiện (Store Hooks)

- **App startup (`App.vue` / `settings.store.ts`):** Sau khi `settingsStore.fetch()` hydrate `uiPrefs`, ghi nhận ngày hôm nay (`YYYY-MM-DD`) vào `distinctLaunchDays` (nếu chưa có) và chạy `evaluate` nếu cần (chỉ ghi nhận ngày, không bật prompt ngay khi vừa mở app).
- **SSH Connect (`sessions.store.ts` + `remoteFs.store.ts`):** Ghi nhận thành công khi connect xong và listing đầu tiên thành công; ghi nhận lỗi khi connect thất bại hoặc socket rớt bất ngờ.
- **SFTP Transfer (`transferQueue.store.ts`):** Gắn hook ngay tại `emitBatchSummary` (khi `failed.length === 0 && done.length > 0` -> success; ngược lại nếu `failed.length > 0` -> error cooldown).
- **Server Monitor (`monitor.store.ts`):** Đếm số mẫu `monitorSample` sạch liên tiếp trong khi `dockTab === 'monitor'` và `status === 'started'`; đặt cooldown nếu `status === 'error'`.
- **Operations & Sidecar (`operations.store.ts`, `useNotify.ts`):** Mọi lỗi thao tác hoặc `sidecarDisconnected` gọi `recordTechnicalError()`.

### 6.3 Điểm truy cập cố định (Permanent Entrypoints)

1. **`src/renderer/src/components/shell/SettingsDialog.vue` (Tab `Updates & About`):**
   - Trên Windows, thêm nhóm `Feedback & Support` với:
     - `Rate on Microsoft Store`: gọi `openMicrosoftStoreReview()` và cập nhật `status = 'rated'`.
     - `Report an issue`: mở Companion tab báo lỗi (có sẵn bộ lọc ẩn danh diagnostics) hoặc `PUBLIC_ISSUE_TRACKER_URL`.
2. **`src/renderer/src/components/shell/CommandPalette.vue`:**
   - Thêm 2 command trên Windows: `Rate Ferry on Microsoft Store` và `Report an issue or send feedback`.

---

## 7. Playbook Phản hồi Review trên Microsoft Store Partner Center

Để duy trì điểm đánh giá cao và hỗ trợ người dùng kịp thời trên Microsoft Store (`9PJPWK568P53`):

### 7.1 Nhịp độ & Nguyên tắc Phản hồi

- **Tần suất kiểm tra:** Kiểm tra mục **Ratings and reviews** trong Microsoft Partner Center ít nhất **2 lần/tuần** (hoặc bật thông báo email khi có review mới).
- **Mục tiêu SLA phản hồi:**
  - Review 1-3 sao hoặc báo lỗi kỹ thuật: phản hồi trong **24-48 giờ**.
  - Review 4-5 sao có góp ý tính năng: phản hồi trong **3-5 ngày**.
- **Quy tắc giọng điệu:** Ngắn gọn, cảm ơn cụ thể chi tiết người dùng nêu, thừa nhận thẳng nếu là lỗi đã biết, tuyệt đối không tranh cãi hoặc đổ lỗi cho người dùng. Không xin người dùng đổi sao trực tiếp trong câu trả lời khi lỗi chưa được xác minh sửa xong; chỉ cập nhật lại câu trả lời sau khi bản vá đã phát hành lên Store.

### 7.2 Quy trình Xử lý 4 Bước

1. **Phân loại review:**
   - `Bug / Crash / SSH failure`: Kiểm tra issue tracker (`ThienNg65/ferry-release`) xem đã có báo cáo tương tự chưa.
   - `Need Clarification`: Người dùng chỉ viết chung chung (ví dụ "Cannot connect" hoặc "App hangs") mà thiếu môi trường/loại server.
   - `Feature Request`: Nhu cầu nằm trong roadmap (hoặc ngoài scope như FTP/RDP).
   - `Positive (4-5 stars)`: Ghi nhận điểm người dùng thích để giữ định hướng sản phẩm.
2. **Phản hồi nhanh trên Partner Center:**
   - Chọn mẫu phù hợp bên dưới, chèn đúng chi tiết người dùng đã nhắc (tính năng, phiên bản, tình huống).
   - Nếu cần thêm log/bước tái hiện, hướng dẫn người dùng dùng tính năng **Report an issue** ngay trong Ferry (tự động che mật khẩu, key, host nhạy cảm qua `companionPrivacy.ts`) hoặc tạo issue tại `https://github.com/ThienNg65/ferry-release/issues`.
3. **Theo dõi sửa lỗi:** Gắn tag liên quan tới Store review vào issue kỹ thuật để ưu tiên trong bản patch kế tiếp.
4. **Cập nhật sau khi phát hành bản vá:** Khi bản build MSIX mới đã live trên Microsoft Store, chỉnh sửa/cập nhật phản hồi trên Partner Center báo rõ phiên bản đã khắc phục (ví dụ `Fixed in v1.12.0`).

### 7.3 Bộ Mẫu Trả lời Chuẩn (Microsoft Store Partner Center)

**Mẫu 1: Cảm ơn review tích cực (4-5 sao)**
> Thank you for taking the time to review Ferry. We are glad the dual-pane SFTP workflow and built-in terminal/log tools fit your daily server work. If there is anything you would like improved next, feel free to reach us anytime at support@ferryssh.com or via Settings > Updates & About > Report an issue.

**Mẫu 2: Review báo lỗi kết nối SSH / Jump Host / Proxy / 2FA**
> Thank you for reporting this connection issue, and sorry for the trouble. SSH handshake failures often depend on auth method, bastion configuration, or proxy settings. Could you share your Ferry version, auth type (password, key, or SSH agent), and the anonymized error message via support@ferryssh.com or the in-app "Report an issue" button (Settings > Updates & About) so The Ferry Team can investigate and fix this promptly?

**Mẫu 3: Review báo lỗi truyền file SFTP / chậm / treo app**
> Thanks for letting us know about this transfer/stability issue. We prioritize fixing reliability bugs first. If possible, please reach us at support@ferryssh.com or open "Report an issue" inside Ferry (Settings > Updates & About) right after reproducing it with your Ferry version and approximate file count/size so we can reproduce and resolve it.

**Mẫu 4: Review thiếu thông tin cần làm rõ (generic 1-3 sao)**
> Thank you for trying Ferry and leaving feedback. We would like to help resolve whatever got in your way. Could you email support@ferryssh.com or use Settings > Updates & About > Report an issue to let us know what step failed (connecting, transferring files, terminal, or monitor)? Every detail helps us fix it quickly.

**Mẫu 5: Review yêu cầu tính năng mới hoặc giao thức ngoài scope (FTP/FTPS/SCP/RDP)**
> Thank you for the suggestion. Ferry currently focuses on SSH/SFTP workflows (dual-pane SFTP, SSH terminal, live tail -F logs, and server monitor) to keep the app lightweight and reliable. We have logged your request for consideration. You can also reach The Ferry Team at support@ferryssh.com or track feature requests at https://github.com/ThienNg65/ferry-release/issues.

**Mẫu 6: Cập nhật lại sau khi đã phát hành bản sửa lỗi**
> Update: This issue has been fixed in Ferry vX.Y.Z on the Microsoft Store. Please update to the latest version and let us know at support@ferryssh.com if everything works smoothly for you now.

---

## 8. Kế hoạch Kiểm thử (Verification Plan cho bước Implement)

Khi chuyển sang giai đoạn viết code, cần kiểm chứng đầy đủ các hạng mục sau:

1. **Unit tests (`vitest`):**
   - Eligibility state machine: không bật ở lần mở đầu tiên; bật đúng sau `>= 2` ngày dùng và đạt ngưỡng SSH/SFTP/Monitor.
   - Error cooldown: lỗi trong phiên khóa prompt ngay trong phiên hiện tại; sau khi restart vẫn khóa nếu chưa đủ 24 giờ từ `lastErrorAt`; hết 24 giờ và có thao tác sạch mới mở lại.
   - Dismiss & Snooze: `Later` / `×` hoãn đúng 14 ngày; `Don't ask again` và `Rate` chặn vĩnh viễn; corrupt JSON hoặc vượt kích thước fallback an toàn.
   - URL allowlist: `openMicrosoftStoreReview()` chỉ cho phép URI Store cố định và fallback `https://apps.microsoft.com/detail/9PJPWK568P53`.
   - Non-Windows gating: không kích hoạt prompt tự động trên macOS/Linux.
2. **UI & Accessibility verification:**
   - Không cướp focus khỏi `TerminalView` hoặc `FileList` khi prompt xuất hiện.
   - Hoạt động đúng ở chế độ `Reduce transparency`, `prefers-reduced-motion: reduce`, zoom `200%`, và chiều rộng tối thiểu `380px`.
3. **Repo verification gates:**
   - Chạy `npm run typecheck`, `npm test`, và `npm run build` đều pass không lỗi.
