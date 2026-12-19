import type { TranslationKey } from "./en";

export const vi: Record<TranslationKey, string> = {
  // Navigation & TitleBar
  "nav.downloads": "Tải xuống",
  "nav.uninstaller": "Gỡ ứng dụng",
  "nav.cleaner": "Dọn dẹp",
  "nav.settings": "Cài đặt",
  "titlebar.checkUpdates": "Kiểm tra cập nhật",
  "titlebar.checking": "Đang kiểm tra...",
  "titlebar.shortcuts": "Bảng phím tắt (?)",
  "titlebar.bridge": "Cầu nối mở rộng tại",
  "titlebar.nativeReady": "Lõi tải sẵn sàng",

  // Settings
  "settings.title": "Cài đặt",
  "settings.subtitle":
    "Ngôn ngữ, giao diện, khởi động cùng Windows, tùy chỉnh Dynamic Island, thư mục lưu và cập nhật có chữ ký số.",
  "settings.language.title": "Ngôn ngữ / Language",
  "settings.language.desc":
    "Chuyển đổi tức thì giữa Tiếng Việt và Tiếng Anh trên toàn bộ Dashboard, Dynamic Island và Trình chụp màn hình.",
  "settings.appearance.title": "Giao diện",
  "settings.appearance.desc":
    "Chuyển đổi giữa chế độ Sáng (Twilight Light) và Tối (Midnight Dark).",
  "settings.appearance.light": "Sáng (Twilight)",
  "settings.appearance.dark": "Tối (Midnight)",
  "settings.islandTheme.title": "Giao diện Dynamic Island",
  "settings.islandTheme.desc":
    "Giữ thanh Island tối kiểu phần cứng, hoặc tự đồng bộ theo giao diện sáng/tối của ứng dụng.",
  "settings.islandDock.title": "Vị trí neo Dynamic Island",
  "settings.islandDock.desc":
    "Kéo tay nắm trên thanh Island để hít vào Giữa trên, Cạnh trái, Cạnh phải hoặc thả tự do.",
  "settings.islandDock.reset": "Đưa về giữa trên",
  "settings.autostart.title": "Khởi động Kestrel cùng Windows",
  "settings.autostart.desc":
    "Chạy ngầm gọn nhẹ ở Khay hệ thống để Dynamic Island và cầu nối tải xuống luôn sẵn sàng.",
  "settings.autohide.title": "Tự ẩn Dynamic Island khi rảnh",
  "settings.autohide.desc":
    "Ẩn thanh Island khi không có hoạt động; tự hiện lại khi tải file, phát nhạc, HUD hệ thống hoặc bấm phím tắt.",
  "settings.capture.title": "Phím tắt Kestrel Capture",
  "settings.capture.desc":
    "Đóng băng màn hình để vẽ ghi chú, OCR tiếng Việt, quét QR, hút màu, ghim ảnh hoặc quay GIF/MP4.",
  "settings.capture.folder": "Thư mục lưu ảnh chụp & video quay",
  "settings.capture.changeFolder": "Đổi thư mục",
  "settings.ocr.title": "OCR Tiếng Việt + Tiếng Anh Offline (Tesseract 5 LSTM)",
  "settings.ocr.install": "Cài gói OCR Tiếng Việt",
  "settings.ocr.ready": "VI + EN Sẵn sàng",
  "settings.ocr.remove": "Xóa gói",
  "settings.ocr.removing": "Đang xóa...",
  "settings.shortcuts.title": "Bảng tổng hợp phím tắt",
  "settings.shortcuts.hint":
    "Nhấn ? ở bất cứ đâu trong Dashboard để mở nhanh bảng phím tắt.",
  "settings.smartBoost.title": "Smart Boost (tự động giải phóng RAM ngầm)",
  "settings.smartBoost.desc":
    "Tự chạy PC Boost (không UAC) khi RAM vượt ngưỡng đã chọn (giãn cách 30 phút, tự tạm dừng khi chơi game/xem video toàn màn hình).",
  "settings.smartBoost.threshold": "Ngưỡng RAM kích hoạt Smart Boost",
  "settings.smartBoost.thresholdDesc":
    "Tự động tối ưu RAM khi dung lượng bộ nhớ đạt mức phần trăm này.",
  "settings.downloads.folder": "Thư mục tải xuống mặc định",
  "settings.downloads.autoCategorize":
    "Tự phân loại file tải vào thư mục riêng (kiểu IDM)",
  "settings.downloads.autoCategorizeDesc":
    "Tự động lưu vào các thư mục con Compressed, Programs, Documents, Music, Video, Images hoặc Other.",
  "settings.downloads.connections": "Số luồng tải song song tối đa",
  "settings.downloads.ffmpeg": "Công cụ FFmpeg (ghép 1080p/4K & Quay GIF/MP4)",
  "settings.downloads.ffmpegInstall": "Cài FFmpeg",
  "settings.downloads.ffmpegInstalled": "Đã cài đặt",
  "settings.downloads.ffmpegSystem": "PATH hệ thống",
  "settings.updates.checkAgain": "Kiểm tra lại",
  "settings.onboarding.replay": "Xem lại hướng dẫn",

  // Settings section headers & quick navigation
  "settings.nav.appearance": "Giao diện",
  "settings.nav.island": "Dynamic Island",
  "settings.nav.capture": "Chụp màn hình",
  "settings.nav.performance": "Hiệu năng",
  "settings.nav.downloads": "Tải xuống",
  "settings.nav.components": "Thành phần tùy chọn",
  "settings.nav.shortcuts": "Phím tắt",
  "settings.nav.help": "Trợ giúp & Cập nhật",
  "settings.section.appearance.desc":
    "Ngôn ngữ giao diện, màu sắc chủ đề và diện mạo Dynamic Island.",
  "settings.section.island.desc":
    "Vị trí neo của Island, cùng hành vi khởi động và tự ẩn.",
  "settings.section.capture.desc":
    "Phím tắt và thư mục lưu ảnh chụp, bản ghi màn hình.",
  "settings.section.performance.desc":
    "Tự động giải phóng RAM ngầm.",
  "settings.section.downloads.desc":
    "Thư mục lưu, tự sắp xếp và số luồng tải song song.",
  "settings.section.components.desc":
    "Chỉ tải khi tính năng cần dùng tới.",
  "settings.section.help.desc":
    "Phiên bản, cập nhật và bảng phím tắt.",
  "settings.islandDock.floating": "Vị trí tự do",
  "settings.islandDock.floatingHint":
    "Island đang ở vị trí bạn kéo thả. Chọn một mốc cố định để neo lại.",
  "settings.components.ffmpegDesc":
    "Ghép video 1080p/4K, chuyển định dạng trên Shelf và quay MP4/GIF.",
  "settings.components.ocrDesc":
    "Tesseract 5 LSTM ngoại tuyến giúp OCR đọc đúng tiếng Việt có dấu.",
  "settings.components.install": "Cài đặt",
  "settings.components.remove": "Xóa",
  "settings.components.ready": "Sẵn sàng",
  "settings.components.installing": "Đang cài...",
  "settings.components.notInstalled": "Chưa cài",
  "settings.hotkeyRow": "Phím tắt toàn cục",
  "settings.hotkeyRowDesc":
    "Bật Dynamic Island hoặc bắt đầu chụp từ bất kỳ ứng dụng nào.",
  "settings.shortcuts.open": "Mở danh sách phím tắt",
  "settings.version.platform":
    "Đang chạy trên {platform} · Đóng Dashboard sẽ giải phóng RAM WebView2.",

  // Dynamic Island
  "island.capture": "Chụp ảnh",
  "island.shelf": "Kệ file",
  "island.focus": "Tập trung",
  "island.cleaner": "Dọn dẹp",
  "island.downloads": "Tải xuống",
  "island.downloadsSub": "Hàng đợi & link",
  "island.uninstaller": "Gỡ cài đặt",
  "island.uninstallerSub": "Quét sạch file sót",
  "island.dropLink": "Thả link để tải ngay",
  "island.stop": "Dừng",
  "island.saving": "Đang lưu...",
  "island.mute": "Tắt mic",
  "island.muted": "ĐÃ TẮT MIC",
  "island.live": "MIC BẬT",
  "island.open": "Mở link",

  // Shortcuts Cheatsheet
  "shortcuts.modalTitle": "Bảng Phím Tắt",
  "shortcuts.global.title": "Phím tắt toàn hệ thống",
  "shortcuts.global.sub": "Hoạt động từ bất kỳ ứng dụng nào trên Windows",
  "shortcuts.global.island": "Bật / mở rộng Dynamic Island",
  "shortcuts.global.capture":
    "Mở Kestrel Capture (chụp, OCR, QR, hút màu, quay MP4/GIF)",
  "shortcuts.island.title": "Dynamic Island & Kệ File (File Shelf)",
  "shortcuts.island.sub": "Thao tác nhanh khi di chuột vào Island",
  "shortcuts.island.paste": "Dán ảnh hoặc văn bản thẳng vào Kệ File",
  "shortcuts.island.esc": "Bỏ ghim và thu gọn Dynamic Island",
  "shortcuts.capture.title": "Kestrel Capture & Mini Recorder",
  "shortcuts.capture.sub": "Dùng sau khi bấm phím tắt chụp màn hình",
  "shortcuts.capture.selectAll": "Chọn toàn màn hình",
  "shortcuts.capture.copy": "Chép vùng đã chọn (hoặc Enter / Nhấp đúp)",
  "shortcuts.capture.save": "Lưu nhanh ảnh PNG vào thư mục Screenshots",
  "shortcuts.capture.saveAs": "Lưu thành… (chọn tên & thư mục riêng)",
  "shortcuts.capture.ocr": "Trích xuất & sao chép chữ offline (OCR)",
  "shortcuts.capture.qr": "Quét mã QR offline (tự nhận diện link web)",
  "shortcuts.capture.eyedropper":
    "Kính lúp hút màu 8× (Click #HEX · Shift+Click RGB)",
  "shortcuts.capture.record":
    "Quay vùng đã chọn ra MP4 hoặc GIF (tự thả vào Kệ File)",
  "shortcuts.capture.pin":
    "Ghim ảnh nổi trên màn hình (Cuộn zoom · Esc đóng)",
  "shortcuts.capture.undo": "Hoàn tác nét vẽ (Ctrl + Y để làm lại)",
  "shortcuts.capture.tools":
    "Công cụ: Chọn · Bút · Mũi tên · Khung · Bôi sáng · Làm mờ · Chữ · Hút màu",
  "shortcuts.capture.esc": "Hủy chụp và khôi phục màn hình",
  "shortcuts.dashboard.title": "Bảng điều khiển (Dashboard)",
  "shortcuts.dashboard.sub": "Phím tắt điều hướng bên trong Kestrel",
  "shortcuts.dashboard.help": "Mở hoặc đóng Bảng Phím Tắt này",
  "shortcuts.dashboard.settings": "Đi nhanh tới Cài đặt",

  // Onboarding 3-Step Wizard
  "onboarding.badge": "Chào mừng đến với Kestrel",
  "onboarding.skip": "Bỏ qua",
  "onboarding.back": "Quay lại",
  "onboarding.next": "Tiếp tục",
  "onboarding.finish": "Bắt đầu dùng Kestrel",
  "onboarding.step1.title": "Chọn ngôn ngữ & phong cách",
  "onboarding.step1.sub":
    "Tùy chỉnh Kestrel hợp gu màn hình của bạn chỉ trong vài giây.",
  "onboarding.step1.lang": "Ngôn ngữ hiển thị",
  "onboarding.step1.theme": "Chế độ màu sắc",
  "onboarding.step1.dock": "Vị trí Dynamic Island",
  "onboarding.step1.dockTop": "Giữa phía trên",
  "onboarding.step1.dockLeft": "Cạnh trái",
  "onboarding.step1.dockRight": "Cạnh phải",
  "onboarding.step2.title": "Siêu năng lực tức thì trên Windows",
  "onboarding.step2.sub":
    "Kestrel chạy êm ở Khay hệ thống — gọi mọi công cụ chỉ với 2 phím tắt.",
  "onboarding.step2.islandTitle": "Dynamic Island & Kệ File (File Shelf)",
  "onboarding.step2.islandDesc":
    "Điều khiển nhạc & âm lượng, kéo thả file để chuyển đổi/chia sẻ, theo dõi tải xuống và giám sát Mic/Webcam kèm nút tắt Mic 1 chạm.",
  "onboarding.step2.captureTitle": "Kestrel Capture Pro & Quay GIF/MP4",
  "onboarding.step2.captureDesc":
    "Vẽ ghi chú & che thông tin nhạy cảm, OCR tiếng Việt (O), quét QR (Q), hút màu kính lúp (I), ghim ảnh (Ctrl+P) và quay vùng màn hình MP4/GIF (G).",
  "onboarding.step2.cleanTitle": "Siêu nhẹ & không chiếm RAM",
  "onboarding.step2.cleanDesc":
    "Đóng Dashboard là trả lại toàn bộ RAM WebView2 ngay lập tức. Chạy Health Check, PC Boost hay Deep Uninstaller bất cứ khi nào cần.",
  "onboarding.step3.title": "Tiện ích mở rộng tùy chọn",
  "onboarding.step3.sub":
    "Bộ cài gốc Kestrel giữ siêu gọn — bạn chỉ cần tải thêm thứ mình dùng và có thể xóa bất cứ lúc nào trong Cài đặt.",
  "onboarding.step3.ocrTitle": "OCR Tiếng Việt + Tiếng Anh Offline",
  "onboarding.step3.ocrDesc":
    "Lõi Tesseract 5 LSTM nhận diện dấu tiếng Việt sắc nét (~32 MB).",
  "onboarding.step3.ffmpegTitle": "FFmpeg (Ghép video 4K & Quay GIF/MP4)",
  "onboarding.step3.ffmpegDesc":
    "Mở khóa ghép video 1080p/4K, chuyển đổi file trên Kệ File và quay màn hình Mini Recorder.",
  "onboarding.step3.extTitle": "Tiện ích mở rộng Chrome / Edge",
  "onboarding.step3.extDesc":
    "Bắt link tải trực tiếp từ trình duyệt sang lõi tải đa luồng Kestrel Native.",
  "onboarding.step3.extBtn": "Tải file ZIP",
  "onboarding.step3.installed": "Sẵn sàng",
};
