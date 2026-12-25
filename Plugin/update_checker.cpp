// AviUtl2を起動したときに、更新があるかチェックしてメニューに表示するプラグイン
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN  // Windows ヘッダの軽量化
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00  // Windows 10 以降を前提にする
#endif
#include <windows.h>
#include <mmreg.h>
#include <shellapi.h>
#include <commctrl.h>
#include <shlobj.h>        // SHGetKnownFolderPath
#include <knownfolders.h>  // FOLDERID_RoamingAppData
#include <urlmon.h>        // 既存URLキャッシュ互換
#include <winhttp.h>       // HTTPS限定の手動リダイレクト
#include <wininet.h>
#include <bcrypt.h>        // ソース別キャッシュ用 SHA-256
#include <math.h>          // sqrt
#if defined(_MSC_VER)
#pragma comment(lib, "urlmon.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "wininet.lib")
#pragma comment(lib, "bcrypt.lib")
#endif

#include <string>
#include <vector>
#include <map>
#include <set>
#include <algorithm>
#include <atomic>
#include <utility>
#include <cwctype>
#include <cctype>
#include <cstdint>

#include "input2.h"

// ------------------------ 定数/グローバル ------------------------
static constexpr UINT ID_MENU_UPDATE = 0xE711;  // メニューID 固定
static constexpr UINT ID_MENU_RECHECK = 0xE712;
static constexpr UINT WM_APP_APPLY_MENU = WM_APP + 100;
static constexpr UINT IDC_LISTVIEW = 2001;
static constexpr UINT IDC_BTN_LAUNCH = 2002;

static const wchar_t kOfficialCatalogIndexUrl[] = L"https://raw.githubusercontent.com/Neosku/aviutl2-catalog-data/main/index.json";

struct CatalogSourceConfig {
    std::wstring url;
    std::wstring cacheDir;
    bool isLocal = false;
    std::wstring error;
};

enum class UpdateCheckStatus {
    Pending = 0,
    UpToDate = 1,
    UpdateAvailable = 2,
    Failed = 3,
};

enum class PluginLocale {
    Ja = 0,
    En = 1,
    Ko = 2,
    ZhCn = 3,
    ZhTw = 4,
};

struct LocalizedStrings {
    const wchar_t* appName;
    const wchar_t* menuUpdate;
    const wchar_t* menuUpdateFailed;
    const wchar_t* menuRecheck;
    const wchar_t* dlgTitle;
    const wchar_t* colPackageId;
    const wchar_t* colCurrentVersion;
    const wchar_t* colLatestVersion;
    const wchar_t* btnLaunch;
    const wchar_t* btnClose;
    const wchar_t* launchErrorTitle;
    const wchar_t* errSettingsMissing;
    const wchar_t* errExePathMissing;
    const wchar_t* errLaunchFailed;
    const wchar_t* msgCheckFailedHeader;
    const wchar_t* msgCheckFailedHint;
    const wchar_t* msgCacheTimePrefix;
    const wchar_t* msgCacheTimeSuffix;
    const wchar_t* msgNoUpdates;
    const wchar_t* errAppConfigDir;
    const wchar_t* errLocalUnsupported;
    const wchar_t* errInvalidSourceKind;
    const wchar_t* errInvalidCustomSource;
    const wchar_t* errCacheIdFailed;
    const wchar_t* errCatalogFetchFailed;
    const wchar_t* errInstalledReadFailed;
    const wchar_t* errInstalledInvalid;
    const wchar_t* errCatalogParseFailed;
};

static const LocalizedStrings& GetLocalizedStrings(PluginLocale locale) {
    static const LocalizedStrings kJa = {
        L"AviUtl2 カタログ",
        L"更新",
        L"更新(確認失敗)",
        L"再確認",
        L"更新が必要なパッケージ",
        L"パッケージ ID",
        L"現在のバージョン",
        L"最新バージョン",
        L"AviUtl2 カタログを起動",
        L"閉じる",
        L"起動エラー",
        L"設定ファイル (custom-settings.json / settings.json) が見つかりません。\n%APPDATA%\\aviutl2-catalog\\ を確認してください。",
        L"設定ファイルに catalog_exe_path が見つかりません。",
        L"AviUtl2 カタログを起動できませんでした。\nパスが正しいか、実行権限があるかをご確認ください。",
        L"更新確認に失敗しました。\n",
        L"ネットワーク接続や設定ファイルを確認してください。",
        L"\n\n（参考: キャッシュ最終取得日時 ",
        L"）",
        L"現在、更新はありません。",
        L"アプリ設定フォルダを取得できませんでした。",
        L"ローカルカタログの更新確認には対応していません。",
        L"カタログソースの種類が不正です。",
        L"カスタムカタログのURLまたはリポジトリ設定が不正です。",
        L"カタログソースのキャッシュIDを作成できませんでした。",
        L"最新のカタログデータを取得できませんでした。",
        L"installed.json の読み込みに失敗しました。",
        L"installed.json の形式が不正です。",
        L"取得したカタログデータの解析に失敗しました。",
    };
    static const LocalizedStrings kEn = {
        L"AviUtl2 Catalog",
        L"Updates",
        L"Updates (Failed)",
        L"Recheck",
        L"Packages with available updates",
        L"Package ID",
        L"Current Version",
        L"Latest Version",
        L"Launch AviUtl2 Catalog",
        L"Close",
        L"Launch Error",
        L"Settings file (custom-settings.json / settings.json) was not found.\nPlease check %APPDATA%\\aviutl2-catalog\\.",
        L"catalog_exe_path was not found in the settings file.",
        L"Could not launch AviUtl2 Catalog.\nPlease verify that the path is valid and executable.",
        L"Failed to check for updates.\n",
        L"Please check your network connection and settings file.",
        L"\n\n(Reference: last cached at ",
        L")",
        L"No updates are currently available.",
        L"Could not locate the application settings directory.",
        L"Update checks are not supported for local catalog sources.",
        L"The configured catalog source kind is invalid.",
        L"The custom catalog URL or repository configuration is invalid.",
        L"Could not generate a cache identifier for the catalog source.",
        L"Could not fetch the latest catalog data.",
        L"Failed to read installed.json.",
        L"installed.json has an invalid format.",
        L"Failed to parse the downloaded catalog data.",
    };
    static const LocalizedStrings kKo = {
        L"AviUtl2 카탈로그",
        L"업데이트",
        L"업데이트(확인 실패)",
        L"다시 확인",
        L"업데이트가 필요한 패키지",
        L"패키지 ID",
        L"현재 버전",
        L"최신 버전",
        L"AviUtl2 카탈로그 실행",
        L"닫기",
        L"실행 오류",
        L"설정 파일(custom-settings.json / settings.json)을 찾을 수 없습니다.\n%APPDATA%\\aviutl2-catalog\\ 경로를 확인해 주세요.",
        L"설정 파일에서 catalog_exe_path를 찾을 수 없습니다.",
        L"AviUtl2 카탈로그를 실행하지 못했습니다.\n경로가 올바른지, 실행 권한이 있는지 확인해 주세요.",
        L"업데이트 확인에 실패했습니다.\n",
        L"네트워크 연결과 설정 파일을 확인해 주세요.",
        L"\n\n(참고: 마지막 캐시 시각 ",
        L")",
        L"현재 사용 가능한 업데이트가 없습니다.",
        L"앱 설정 폴더를 가져오지 못했습니다.",
        L"로컬 카탈로그의 업데이트 확인은 지원하지 않습니다.",
        L"카탈로그 소스 종류가 올바르지 않습니다.",
        L"사용자 지정 카탈로그 URL 또는 저장소 설정이 올바르지 않습니다.",
        L"카탈로그 소스의 캐시 ID를 생성하지 못했습니다.",
        L"최신 카탈로그 데이터를 가져오지 못했습니다.",
        L"installed.json 파일을 읽지 못했습니다.",
        L"installed.json 형식이 올바르지 않습니다.",
        L"가져온 카탈로그 데이터를 분석하지 못했습니다.",
    };
    static const LocalizedStrings kZhCn = {
        L"AviUtl2 目录",
        L"更新",
        L"更新(检查失败)",
        L"重新检查",
        L"需要更新的软件包",
        L"软件包 ID",
        L"当前版本",
        L"最新版本",
        L"启动 AviUtl2 目录",
        L"关闭",
        L"启动错误",
        L"未找到配置文件 (custom-settings.json / settings.json)。\n请检查 %APPDATA%\\aviutl2-catalog\\。",
        L"配置文件中未找到 catalog_exe_path。",
        L"无法启动 AviUtl2 目录。\n请确认路径是否正确以及是否具有执行权限。",
        L"检查更新失败。\n",
        L"请检查网络连接和配置文件。",
        L"\n\n（参考：上次缓存时间 ",
        L"）",
        L"当前没有可用更新。",
        L"无法获取应用配置文件夹。",
        L"不支持本地目录来源的更新检查。",
        L"目录来源类型无效。",
        L"自定义目录的 URL 或仓库配置无效。",
        L"无法生成目录来源的缓存 ID。",
        L"无法获取最新的目录数据。",
        L"读取 installed.json 失败。",
        L"installed.json 格式无效。",
        L"解析下载的目录数据失败。",
    };
    static const LocalizedStrings kZhTw = {
        L"AviUtl2 目錄",
        L"更新",
        L"更新(檢查失敗)",
        L"重新檢查",
        L"需要更新的套件",
        L"套件 ID",
        L"目前版本",
        L"最新版本",
        L"啟動 AviUtl2 目錄",
        L"關閉",
        L"啟動錯誤",
        L"找不到設定檔 (custom-settings.json / settings.json)。\n請檢查 %APPDATA%\\aviutl2-catalog\\。",
        L"設定檔中找不到 catalog_exe_path。",
        L"無法啟動 AviUtl2 目錄。\n請確認路徑是否正確以及是否具有執行權限。",
        L"檢查更新失敗。\n",
        L"請檢查網路連線與設定檔。",
        L"\n\n（參考：上次快取時間 ",
        L"）",
        L"目前沒有可用更新。",
        L"無法取得應用程式設定資料夾。",
        L"不支援本機目錄來源的更新檢查。",
        L"目錄來源類型無效。",
        L"自訂目錄的 URL 或儲存庫設定無效。",
        L"無法產生目錄來源的快取 ID。",
        L"無法取得最新的目錄資料。",
        L"讀取 installed.json 失敗。",
        L"installed.json 格式無效。",
        L"解析下載的目錄資料失敗。",
    };
    switch (locale) {
        case PluginLocale::En: return kEn;
        case PluginLocale::Ko: return kKo;
        case PluginLocale::ZhCn: return kZhCn;
        case PluginLocale::ZhTw: return kZhTw;
        case PluginLocale::Ja:
        default: return kJa;
    }
}

static PluginLocale ParsePluginLocale(const std::string& raw) {
    size_t start = 0;
    size_t end = raw.size();
    while (start < end && std::isspace(static_cast<unsigned char>(raw[start]))) ++start;
    while (end > start && std::isspace(static_cast<unsigned char>(raw[end - 1]))) --end;
    std::string norm;
    norm.reserve(end - start);
    for (size_t i = start; i < end; ++i) {
        char c = static_cast<char>(std::tolower(static_cast<unsigned char>(raw[i])));
        norm.push_back(c == '_' ? '-' : c);
    }
    if (norm == "en" || norm.rfind("en-", 0) == 0) return PluginLocale::En;
    if (norm == "ko" || norm.rfind("ko-", 0) == 0) return PluginLocale::Ko;
    if (norm == "zh-tw" || norm == "zh-hk" || norm == "zh-mo" || norm.rfind("zh-hant", 0) == 0) {
        return PluginLocale::ZhTw;
    }
    if (norm == "zh" || norm == "zh-cn" || norm == "zh-sg" || norm.rfind("zh-hans", 0) == 0 ||
        norm.rfind("zh-", 0) == 0) {
        return PluginLocale::ZhCn;
    }
    return PluginLocale::Ja;
}

struct UpdateEntry {
    std::wstring id;
    std::wstring installed;
    std::wstring latest;
};

struct ScopedSrwLock {
    SRWLOCK& lock;
    explicit ScopedSrwLock(SRWLOCK& l) : lock(l) { AcquireSRWLockExclusive(&lock); }
    ~ScopedSrwLock() { ReleaseSRWLockExclusive(&lock); }
    ScopedSrwLock(const ScopedSrwLock&) = delete;
    ScopedSrwLock& operator=(const ScopedSrwLock&) = delete;
};

static SRWLOCK g_StateLock = SRWLOCK_INIT;
static std::atomic<WNDPROC> g_OrigWndProc{nullptr};
static std::atomic<bool> g_PluginStarted{false};
static std::atomic<bool> g_Stopping{false};
static HWND g_MainWnd = nullptr;
static HINSTANCE g_hInst = nullptr;

static bool g_MenuReady = false;        // 起動直後はメニューを出さない
static bool g_CheckRunning = false;
static DWORD WINAPI WorkerThread(LPVOID);
static UpdateCheckStatus g_CheckStatus = UpdateCheckStatus::Pending;
static PluginLocale g_Locale = PluginLocale::Ja;
static std::wstring g_LastCacheTime;    // 失敗時に参考表示するキャッシュ更新日時
static std::wstring g_CheckErrorDetail;
static std::vector<UpdateEntry> g_Updates;  // 比較結果

// UI スレッドのみが操作
static HBITMAP g_hBmpUpdateAvail = nullptr;
static HBITMAP g_hBmpUpdateNone = nullptr;
static HBITMAP g_hBmpCheckFailed = nullptr;
static int g_MenuIconSizePx = 0;

// ------------------------ ユーティリティ ------------------------
// 画面スケーリング（DPI）関連のユーティリティ
static float GetScaleForHwnd(HWND hWnd) {
    UINT dpi = 96;
    typedef UINT(WINAPI * PFN_GetDpiForWindow)(HWND);
    static PFN_GetDpiForWindow pGetDpiForWindow = (PFN_GetDpiForWindow)GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetDpiForWindow");
    if (pGetDpiForWindow) {
        dpi = pGetDpiForWindow(hWnd);
    } else {
        HDC hdc = GetDC(hWnd ? hWnd : nullptr);
        if (hdc) {
            int dpix = GetDeviceCaps(hdc, LOGPIXELSX);
            if (dpix > 0) dpi = (UINT)dpix;
            ReleaseDC(hWnd ? hWnd : nullptr, hdc);
        }
    }
    if (dpi < 96) dpi = 96;
    return (float)dpi / 96.0f;
}

static inline int ScalePx(int v, float s) { return (int)(v * s + 0.5f); }

// UI 用に少し抑えたスケール（高DPIで大きくなりすぎないよう緩和）
static float GetUiScaleForHwnd(HWND hWnd) {
    float s = GetScaleForHwnd(hWnd);
    if (s <= 1.0f) return 1.0f;
    return 1.0f + (s - 1.0f) * 0.8f;
}

// AppData/Roaming のパスを取得（C:\\Users\\<name>\\AppData\\Roaming）
static std::wstring GetRoamingAppDataDir() {
    PWSTR psz = nullptr;
    std::wstring path;
    HRESULT hr = SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &psz);
    if (SUCCEEDED(hr) && psz) {
        path.assign(psz);
        CoTaskMemFree(psz);
    }
    return path;
}

static std::wstring JoinPath(const std::wstring& a, const std::wstring& b) {
    if (a.empty()) return b;
    if (b.empty()) return a;
    if (a.back() == L'\\' || a.back() == L'/') return a + b;
    return a + L"\\" + b;
}

// ディレクトリパス全体を作成
static bool EnsureDir(const std::wstring& path) {
    if (path.empty()) return false;
    size_t pos = 0;
    while (true) {
        pos = path.find_first_of(L"/\\", pos + 1);
        std::wstring cur = (pos == std::wstring::npos) ? path : path.substr(0, pos);
        if (!cur.empty()) CreateDirectoryW(cur.c_str(), nullptr);
        if (pos == std::wstring::npos) break;
    }
    DWORD attr = GetFileAttributesW(path.c_str());
    return attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY) != 0;
}

// 指定パスのファイルを全読み込みしてバイト列（std::string）に格納
static bool ReadFileAll(const std::wstring& path, std::string& out, DWORD* outLastError = nullptr) {
    if (outLastError) *outLastError = ERROR_SUCCESS;
    if (path.empty()) {
        if (outLastError) *outLastError = ERROR_INVALID_PARAMETER;
        return false;
    }
    HANDLE h = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) {
        if (outLastError) *outLastError = GetLastError();
        return false;
    }
    LARGE_INTEGER li{};
    if (!GetFileSizeEx(h, &li)) {
        if (outLastError) *outLastError = GetLastError();
        CloseHandle(h);
        return false;
    }
    if (li.QuadPart < 0 || li.QuadPart > (LONGLONG)(64ull * 1024 * 1024)) {
        if (outLastError) *outLastError = ERROR_FILE_TOO_LARGE;
        CloseHandle(h);
        return false;
    }
    DWORD size = (DWORD)li.QuadPart;
    out.resize(size);
    DWORD totalRead = 0;
    while (totalRead < size) {
        DWORD chunk = 0;
        if (!ReadFile(h, out.data() + totalRead, size - totalRead, &chunk, nullptr)) {
            if (outLastError) *outLastError = GetLastError();
            CloseHandle(h);
            return false;
        }
        if (chunk == 0) break;
        totalRead += chunk;
    }
    CloseHandle(h);
    out.resize(totalRead);
    return true;
}

// ファイルの最終更新日時をローカル時刻文字列 (YYYY/MM/DD HH:MM) で取得
static std::wstring FormatFileLastWriteLocalTime(const std::wstring& path) {
    WIN32_FILE_ATTRIBUTE_DATA fad{};
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &fad)) {
        return L"";
    }
    FILETIME localFt{};
    SYSTEMTIME st{};
    if (!FileTimeToLocalFileTime(&fad.ftLastWriteTime, &localFt)) return L"";
    if (!FileTimeToSystemTime(&localFt, &st)) return L"";
    wchar_t buf[64] = {};
    wsprintfW(buf, L"%04u/%02u/%02u %02u:%02u",
              (unsigned)st.wYear, (unsigned)st.wMonth, (unsigned)st.wDay,
              (unsigned)st.wHour, (unsigned)st.wMinute);
    return std::wstring(buf);
}

// UTF-8 を UTF-16 に変換
static std::string W2U8(const std::wstring& s) {
    if (s.empty()) return {};
    int len = WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0, nullptr, nullptr);
    if (len <= 0) return {};
    std::string out((size_t)len, '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), (int)s.size(), out.data(), len, nullptr, nullptr);
    return out;
}

static std::wstring U82W(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
    if (len <= 0) return {};
    std::wstring ws((size_t)len, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), ws.data(), len);
    return ws;
}

// ------------------------ メニューアイコン作成 ------------------------

// 指定色の円形ビットマップを作成
static HBITMAP MakeCircleBitmap(COLORREF color, int size = 16) {
    BITMAPINFO bmi = {};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = size;
    bmi.bmiHeader.biHeight = -size;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;
    void* pBits = nullptr;
    HDC hdcScreen = GetDC(nullptr);
    HBITMAP hBitmap = CreateDIBSection(hdcScreen, &bmi, DIB_RGB_COLORS, &pBits, nullptr, 0);
    ReleaseDC(nullptr, hdcScreen);
    if (!hBitmap || !pBits) return nullptr;
    DWORD* pixels = (DWORD*)pBits;
    BYTE r = GetRValue(color);
    BYTE g = GetGValue(color);
    BYTE b = GetBValue(color);
    float centerX = size / 2.0f;
    float centerY = size / 2.0f;
    float radius = (size - 2) / 2.0f;
    for (int y = 0; y < size; y++) {
        for (int x = 0; x < size; x++) {
            float dx = x - centerX;
            float dy = y - centerY;
            float distance = sqrtf(dx * dx + dy * dy);
            BYTE alpha = 0;
            if (distance <= radius) {
                if (distance >= radius - 1.0f) {
                    alpha = (BYTE)((radius - distance) * 255);
                } else {
                    alpha = 255;
                }
            }
            BYTE premult_r = (r * alpha) / 255;
            BYTE premult_g = (g * alpha) / 255;
            BYTE premult_b = (b * alpha) / 255;
            pixels[y * size + x] = (alpha << 24) | (premult_r << 16) | (premult_g << 8) | premult_b;
        }
    }
    return hBitmap;
}

// 指定ウィンドウの DPI からメニューアイコン推奨サイズを取得
static int GetMenuIconSizeForHwnd(HWND hWnd) {
    const float s = GetUiScaleForHwnd(hWnd);
    const int baseDip = 10;
    const int minDip = 7;
    int dipPx = ScalePx(baseDip, s);
    int minPx = ScalePx(minDip, s);

    typedef int(WINAPI * PFN_GetSystemMetricsForDpi)(int, UINT);
    typedef UINT(WINAPI * PFN_GetDpiForWindow)(HWND);
    static PFN_GetSystemMetricsForDpi pGetSysMetForDpi = (PFN_GetSystemMetricsForDpi)GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetSystemMetricsForDpi");
    static PFN_GetDpiForWindow pGetDpiForWindow = (PFN_GetDpiForWindow)GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetDpiForWindow");
    if (pGetSysMetForDpi && pGetDpiForWindow && hWnd) {
        UINT dpi = pGetDpiForWindow(hWnd);
        int w = pGetSysMetForDpi(SM_CXMENUCHECK, dpi);
        int h = pGetSysMetForDpi(SM_CYMENUCHECK, dpi);
        int sys = (w > 0 && h > 0) ? (w < h ? w : h) : 0;
        int sz = (sys > 0) ? std::min(dipPx, sys) : dipPx;
        if (sz < minPx) sz = minPx;
        return sz;
    }
    if (dipPx < minPx) dipPx = minPx;
    return dipPx;
}

// DPI に応じたメニューアイコンを用意（サイズが変われば作り直し）
static void EnsureMenuIcons(HWND hWnd) {
    int desired = GetMenuIconSizeForHwnd(hWnd);
    if (desired <= 0) desired = 16;
    if (g_MenuIconSizePx != desired || !g_hBmpUpdateAvail || !g_hBmpUpdateNone || !g_hBmpCheckFailed) {
        if (g_hBmpUpdateAvail) {
            DeleteObject(g_hBmpUpdateAvail);
            g_hBmpUpdateAvail = nullptr;
        }
        if (g_hBmpUpdateNone) {
            DeleteObject(g_hBmpUpdateNone);
            g_hBmpUpdateNone = nullptr;
        }
        if (g_hBmpCheckFailed) {
            DeleteObject(g_hBmpCheckFailed);
            g_hBmpCheckFailed = nullptr;
        }
        g_hBmpUpdateAvail = MakeCircleBitmap(RGB(76, 175, 80), desired);
        g_hBmpUpdateNone = MakeCircleBitmap(RGB(153, 153, 153), desired);
        g_hBmpCheckFailed = MakeCircleBitmap(RGB(245, 158, 11), desired);
        g_MenuIconSizePx = desired;
    }
}

// メニューアイコンをクリーンアップ
static void CleanupMenuIcons() {
    if (g_hBmpUpdateAvail) {
        DeleteObject(g_hBmpUpdateAvail);
        g_hBmpUpdateAvail = nullptr;
    }
    if (g_hBmpUpdateNone) {
        DeleteObject(g_hBmpUpdateNone);
        g_hBmpUpdateNone = nullptr;
    }
    if (g_hBmpCheckFailed) {
        DeleteObject(g_hBmpCheckFailed);
        g_hBmpCheckFailed = nullptr;
    }
    g_MenuIconSizePx = 0;
}

// ------------------------ JSON パーサー ------------------------

static inline bool IsJsonSpace(char c) {
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

static void SkipJsonBomAndSpace(const std::string& s, size_t& i) {
    if (i == 0 && s.size() >= 3 &&
        (unsigned char)s[0] == 0xEF && (unsigned char)s[1] == 0xBB && (unsigned char)s[2] == 0xBF) {
        i = 3;
    }
    while (i < s.size() && IsJsonSpace(s[i])) ++i;
}

static void SkipJsonSpace(const std::string& s, size_t& i) {
    while (i < s.size() && IsJsonSpace(s[i])) ++i;
}

static int HexDigitValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    return -1;
}

static bool ParseHex4(const std::string& s, size_t i, uint32_t& out) {
    if (i + 4 > s.size()) return false;
    uint32_t v = 0;
    for (size_t k = 0; k < 4; ++k) {
        int d = HexDigitValue(s[i + k]);
        if (d < 0) return false;
        v = (v << 4) | (uint32_t)d;
    }
    out = v;
    return true;
}

static void AppendUtf8CodePoint(std::string& out, uint32_t cp) {
    if (cp <= 0x7Fu) {
        out.push_back((char)cp);
    } else if (cp <= 0x7FFu) {
        out.push_back((char)(0xC0u | ((cp >> 6) & 0x1Fu)));
        out.push_back((char)(0x80u | (cp & 0x3Fu)));
    } else if (cp <= 0xFFFFu) {
        out.push_back((char)(0xE0u | ((cp >> 12) & 0x0Fu)));
        out.push_back((char)(0x80u | ((cp >> 6) & 0x3Fu)));
        out.push_back((char)(0x80u | (cp & 0x3Fu)));
    } else if (cp <= 0x10FFFFu) {
        out.push_back((char)(0xF0u | ((cp >> 18) & 0x07u)));
        out.push_back((char)(0x80u | ((cp >> 12) & 0x3Fu)));
        out.push_back((char)(0x80u | ((cp >> 6) & 0x3Fu)));
        out.push_back((char)(0x80u | (cp & 0x3Fu)));
    }
}

// i は開始の '"' を指していること。成功時は終了 '"' の次へ進む。
static bool ParseJsonString(const std::string& s, size_t& i, std::string& out) {
    if (i >= s.size() || s[i] != '"') return false;
    ++i;
    std::string acc;
    while (i < s.size()) {
        unsigned char ch = (unsigned char)s[i++];
        if (ch == '"') {
            out = std::move(acc);
            return true;
        }
        if (ch < 0x20) return false;
        if (ch == '\\') {
            if (i >= s.size()) return false;
            char esc = s[i++];
            switch (esc) {
                case '"': acc.push_back('"'); break;
                case '\\': acc.push_back('\\'); break;
                case '/': acc.push_back('/'); break;
                case 'b': acc.push_back('\b'); break;
                case 'f': acc.push_back('\f'); break;
                case 'n': acc.push_back('\n'); break;
                case 'r': acc.push_back('\r'); break;
                case 't': acc.push_back('\t'); break;
                case 'u': {
                    uint32_t u1 = 0;
                    if (!ParseHex4(s, i, u1)) return false;
                    i += 4;
                    if (u1 >= 0xD800u && u1 <= 0xDBFFu) {
                        if (i + 6 <= s.size() && s[i] == '\\' && s[i + 1] == 'u') {
                            uint32_t u2 = 0;
                            if (ParseHex4(s, i + 2, u2) && u2 >= 0xDC00u && u2 <= 0xDFFFu) {
                                i += 6;
                                uint32_t cp = 0x10000u + (((u1 - 0xD800u) << 10) | (u2 - 0xDC00u));
                                AppendUtf8CodePoint(acc, cp);
                                break;
                            }
                        }
                        return false;
                    }
                    if (u1 >= 0xDC00u && u1 <= 0xDFFFu) return false;
                    AppendUtf8CodePoint(acc, u1);
                    break;
                }
                default:
                    return false;
            }
        } else {
            acc.push_back((char)ch);
        }
    }
    return false;
}

static bool SkipJsonValue(const std::string& s, size_t& i, int depth = 0) {
    if (depth > 64) return false;
    SkipJsonSpace(s, i);
    if (i >= s.size()) return false;
    char c = s[i];
    if (c == '"') {
        std::string dummy;
        return ParseJsonString(s, i, dummy);
    }
    if (c == '{') {
        ++i;
        SkipJsonSpace(s, i);
        if (i < s.size() && s[i] == '}') {
            ++i;
            return true;
        }
        while (i < s.size()) {
            SkipJsonSpace(s, i);
            std::string key;
            if (!ParseJsonString(s, i, key)) return false;
            SkipJsonSpace(s, i);
            if (i >= s.size() || s[i] != ':') return false;
            ++i;
            if (!SkipJsonValue(s, i, depth + 1)) return false;
            SkipJsonSpace(s, i);
            if (i >= s.size()) return false;
            if (s[i] == ',') {
                ++i;
                continue;
            }
            if (s[i] == '}') {
                ++i;
                return true;
            }
            return false;
        }
        return false;
    }
    if (c == '[') {
        ++i;
        SkipJsonSpace(s, i);
        if (i < s.size() && s[i] == ']') {
            ++i;
            return true;
        }
        while (i < s.size()) {
            if (!SkipJsonValue(s, i, depth + 1)) return false;
            SkipJsonSpace(s, i);
            if (i >= s.size()) return false;
            if (s[i] == ',') {
                ++i;
                continue;
            }
            if (s[i] == ']') {
                ++i;
                return true;
            }
            return false;
        }
        return false;
    }
    if (s.compare(i, 4, "true") == 0) {
        i += 4;
        return true;
    }
    if (s.compare(i, 5, "false") == 0) {
        i += 5;
        return true;
    }
    if (s.compare(i, 4, "null") == 0) {
        i += 4;
        return true;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
        if (c == '-') ++i;
        if (i >= s.size() || s[i] < '0' || s[i] > '9') return false;
        if (s[i] == '0') {
            ++i;
        } else {
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        }
        if (i < s.size() && s[i] == '.') {
            ++i;
            if (i >= s.size() || s[i] < '0' || s[i] > '9') return false;
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        }
        if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
            ++i;
            if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
            if (i >= s.size() || s[i] < '0' || s[i] > '9') return false;
            while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
        }
        return true;
    }
    return false;
}

// installed.json ({ "id": "ver", ... }) を厳密に解析する
static bool ParseInstalledJson(const std::string& json, std::map<std::wstring, std::wstring>& out) {
    out.clear();
    size_t i = 0;
    SkipJsonBomAndSpace(json, i);
    if (i >= json.size() || json[i] != '{') return false;
    ++i;
    SkipJsonSpace(json, i);
    if (i < json.size() && json[i] == '}') {
        ++i;
        SkipJsonSpace(json, i);
        return i == json.size();
    }
    while (i < json.size()) {
        SkipJsonSpace(json, i);
        std::string key;
        if (!ParseJsonString(json, i, key)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size() || json[i] != ':') return false;
        ++i;
        SkipJsonSpace(json, i);
        if (i < json.size() && json[i] == '"') {
            std::string val;
            if (!ParseJsonString(json, i, val)) return false;
            if (!key.empty()) {
                out[U82W(key)] = U82W(val);
            }
        } else {
            if (!SkipJsonValue(json, i)) return false;
        }
        SkipJsonSpace(json, i);
        if (i >= json.size()) return false;
        if (json[i] == ',') {
            ++i;
            continue;
        }
        if (json[i] == '}') {
            ++i;
            SkipJsonSpace(json, i);
            return i == json.size();
        }
        return false;
    }
    return false;
}

// index.json から指定 ID の最新バージョンをネスト安全に抽出する
static bool ParseIndexLatestJsonFiltered(
    const std::string& json,
    const std::vector<std::wstring>& idsWanted,
    std::map<std::wstring, std::wstring>& out) {
    out.clear();
    std::set<std::wstring> wantedSet(idsWanted.begin(), idsWanted.end());
    size_t i = 0;
    SkipJsonBomAndSpace(json, i);
    if (i >= json.size() || json[i] != '[') return false;
    ++i;
    SkipJsonSpace(json, i);
    if (i < json.size() && json[i] == ']') {
        ++i;
        SkipJsonSpace(json, i);
        return i == json.size();
    }
    while (i < json.size()) {
        SkipJsonSpace(json, i);
        if (i >= json.size()) return false;
        if (json[i] == '{') {
            ++i;
            SkipJsonSpace(json, i);
            std::string idUtf8;
            std::string latestUtf8;
            bool hasId = false;
            bool hasLatest = false;
            if (i < json.size() && json[i] == '}') {
                ++i;
            } else {
                while (i < json.size()) {
                    SkipJsonSpace(json, i);
                    std::string key;
                    if (!ParseJsonString(json, i, key)) return false;
                    SkipJsonSpace(json, i);
                    if (i >= json.size() || json[i] != ':') return false;
                    ++i;
                    SkipJsonSpace(json, i);
                    if (key == "id" && i < json.size() && json[i] == '"') {
                        if (!ParseJsonString(json, i, idUtf8)) return false;
                        hasId = true;
                    } else if (key == "latest-version" && i < json.size() && json[i] == '"') {
                        if (!ParseJsonString(json, i, latestUtf8)) return false;
                        hasLatest = true;
                    } else {
                        if (!SkipJsonValue(json, i)) return false;
                    }
                    SkipJsonSpace(json, i);
                    if (i >= json.size()) return false;
                    if (json[i] == ',') {
                        ++i;
                        continue;
                    }
                    if (json[i] == '}') {
                        ++i;
                        break;
                    }
                    return false;
                }
            }
            if (hasId && hasLatest && !wantedSet.empty()) {
                std::wstring idW = U82W(idUtf8);
                if (wantedSet.find(idW) != wantedSet.end()) {
                    out[idW] = U82W(latestUtf8);
                }
            }
        } else {
            if (!SkipJsonValue(json, i)) return false;
        }
        SkipJsonSpace(json, i);
        if (i >= json.size()) return false;
        if (json[i] == ',') {
            ++i;
            continue;
        }
        if (json[i] == ']') {
            ++i;
            SkipJsonSpace(json, i);
            return i == json.size();
        }
        return false;
    }
    return false;
}

static bool JsonFindString(const std::string& json, const char* targetKey, std::string& out) {
    size_t i = 0;
    SkipJsonBomAndSpace(json, i);
    if (i >= json.size() || json[i] != '{') return false;
    ++i;
    SkipJsonSpace(json, i);
    if (i < json.size() && json[i] == '}') return false;
    while (i < json.size()) {
        SkipJsonSpace(json, i);
        std::string key;
        if (!ParseJsonString(json, i, key)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size() || json[i] != ':') return false;
        ++i;
        SkipJsonSpace(json, i);
        if (key == targetKey && i < json.size() && json[i] == '"') {
            return ParseJsonString(json, i, out);
        }
        if (!SkipJsonValue(json, i)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size()) return false;
        if (json[i] == ',') {
            ++i;
            continue;
        }
        if (json[i] == '}') return false;
        return false;
    }
    return false;
}

static bool JsonFindBool(const std::string& json, const char* targetKey, bool& out) {
    size_t i = 0;
    SkipJsonBomAndSpace(json, i);
    if (i >= json.size() || json[i] != '{') return false;
    ++i;
    while (i < json.size()) {
        SkipJsonSpace(json, i);
        std::string key;
        if (!ParseJsonString(json, i, key)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size() || json[i] != ':') return false;
        ++i;
        SkipJsonSpace(json, i);
        if (key == targetKey) {
            if (json.compare(i, 4, "true") == 0) { out = true; return true; }
            if (json.compare(i, 5, "false") == 0) { out = false; return true; }
            return false;
        }
        if (!SkipJsonValue(json, i)) return false;
        SkipJsonSpace(json, i);
        if (i < json.size() && json[i] == ',') { ++i; continue; }
        return false;
    }
    return false;
}

static std::wstring Sha256Hex(const std::wstring& input) {
    std::string utf8 = W2U8(input);
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) return L"";
    BYTE digest[32] = {};
    NTSTATUS status = BCryptHash(
        algorithm,
        nullptr,
        0,
        reinterpret_cast<PUCHAR>(utf8.data()),
        (ULONG)utf8.size(),
        digest,
        (ULONG)sizeof(digest));
    BCryptCloseAlgorithmProvider(algorithm, 0);
    if (status != 0) return L"";
    static const wchar_t* digits = L"0123456789abcdef";
    std::wstring out;
    out.reserve(64);
    for (BYTE byte : digest) {
        out.push_back(digits[byte >> 4]);
        out.push_back(digits[byte & 0x0F]);
    }
    return out;
}

// ------------------------ jsonの取得/比較 処理 ------------------------
// %APPDATA%\aviutl2-catalogを返す
static std::wstring GetAppCatalogRoot() {
    std::wstring appdata = GetRoamingAppDataDir();
    if (appdata.empty()) return L"";
    return JoinPath(appdata, L"aviutl2-catalog");
}

static PluginLocale ResolveConfiguredLocale() {
    const std::wstring root = GetAppCatalogRoot();
    if (root.empty()) return PluginLocale::Ja;
    const wchar_t* candidates[2] = {L"custom-settings.json", L"settings.json"};
    for (const wchar_t* name : candidates) {
        std::string data;
        if (!ReadFileAll(JoinPath(root, name), data)) continue;
        std::string rawLocale;
        if (JsonFindString(data, "locale", rawLocale) && !rawLocale.empty()) {
            return ParsePluginLocale(rawLocale);
        }
    }
    return PluginLocale::Ja;
}

static std::string TrimAscii(const std::string& s) {
    size_t a = 0;
    size_t b = s.size();
    while (a < b && std::isspace(static_cast<unsigned char>(s[a]))) ++a;
    while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) --b;
    return s.substr(a, b - a);
}

static CatalogSourceConfig ResolveCatalogSourceConfig(const LocalizedStrings& str) {
    CatalogSourceConfig config;
    config.url = kOfficialCatalogIndexUrl;
    const std::wstring root = GetAppCatalogRoot();
    if (root.empty()) {
        config.error = str.errAppConfigDir;
        return config;
    }
    config.cacheDir = JoinPath(root, L"catalog");
    const wchar_t* candidates[2] = {L"custom-settings.json", L"settings.json"};
    for (const wchar_t* name : candidates) {
        std::string data;
        if (!ReadFileAll(JoinPath(root, name), data)) continue;
        size_t parsedEnd = 0;
        SkipJsonBomAndSpace(data, parsedEnd);
        if (!SkipJsonValue(data, parsedEnd)) continue;
        SkipJsonSpace(data, parsedEnd);
        if (parsedEnd != data.size()) continue;

        std::string kind;
        if (JsonFindString(data, "catalog_source_kind", kind)) {
            if (kind == "official") return config;
            if (kind == "local") {
                config.isLocal = true;
                config.error = str.errLocalUnsupported;
                return config;
            }
            if (kind != "github") {
                config.error = str.errInvalidSourceKind;
                return config;
            }
            std::string url;
            std::string repository;
            std::string ref;
            std::string commit;
            bool hasCommit = JsonFindString(data, "catalog_commit_sha", commit);
            if (hasCommit) {
                commit = TrimAscii(commit);
                std::transform(commit.begin(), commit.end(), commit.begin(), [](unsigned char c) {
                    return static_cast<char>(std::tolower(c));
                });
                hasCommit = !commit.empty();
            }
            if (!JsonFindString(data, "catalog_index_url", url) ||
                !JsonFindString(data, "catalog_repository", repository) ||
                !JsonFindString(data, "catalog_ref", ref) ||
                url.rfind("https://", 0) != 0 || repository.empty() || ref.empty() ||
                (hasCommit && (commit.size() != 40 || !std::all_of(commit.begin(), commit.end(), [](unsigned char c) { return std::isxdigit(c) != 0; })))) {
                config.error = str.errInvalidCustomSource;
                return config;
            }
            std::wstring normalizedRepository = U82W(repository);
            std::transform(normalizedRepository.begin(), normalizedRepository.end(), normalizedRepository.begin(), towlower);
            std::wstring sourceId = L"github:" + normalizedRepository + L"@" + U82W(ref);
            if (hasCommit) sourceId += L"#" + U82W(commit);
            std::wstring hash = Sha256Hex(sourceId);
            if (hash.empty()) {
                config.error = str.errCacheIdFailed;
                return config;
            }
            config.url = U82W(url);
            config.cacheDir = JoinPath(JoinPath(root, L"catalog\\v1"), hash);
            return config;
        }
        bool legacyLocal = false;
        if (JsonFindBool(data, "local_mode_enabled", legacyLocal) && legacyLocal) {
            config.isLocal = true;
            config.error = str.errLocalUnsupported;
            return config;
        }
        return config;
    }
    return config;
}

static void ClearWinInetCacheEntryBestEffort(const wchar_t* url) {
    typedef BOOL(WINAPI * PFN_DeleteUrlCacheEntryW)(LPCWSTR);
    HMODULE hWinInet = LoadLibraryW(L"wininet.dll");
    if (!hWinInet) return;
    PFN_DeleteUrlCacheEntryW pDelete = (PFN_DeleteUrlCacheEntryW)GetProcAddress(hWinInet, "DeleteUrlCacheEntryW");
    if (pDelete) {
        pDelete(url);
    }
    FreeLibrary(hWinInet);
}

static constexpr uint64_t kMaxIndexDownloadBytes = 64ull * 1024ull * 1024ull;

static bool DownloadFileHttps(const wchar_t* initialUrl, const wchar_t* destinationPath) {
    HINTERNET session = WinHttpOpen(L"AviUtl2Catalog-UpdateChecker/1", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                    WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return false;
    // タイムアウトを設定してネットワーク停滞による永続ブロックを防ぐ
    WinHttpSetTimeouts(session, 15000, 15000, 30000, 30000);
    std::wstring currentUrl = initialUrl;
    bool succeeded = false;
    for (int redirectCount = 0; redirectCount < 6; ++redirectCount) {
        URL_COMPONENTS parts{sizeof(parts)};
        parts.dwHostNameLength = (DWORD)-1;
        parts.dwUrlPathLength = (DWORD)-1;
        parts.dwExtraInfoLength = (DWORD)-1;
        if (!WinHttpCrackUrl(currentUrl.c_str(), (DWORD)currentUrl.size(), 0, &parts) ||
            parts.nScheme != INTERNET_SCHEME_HTTPS) {
            break;
        }
        std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
        std::wstring resource = L"/";
        if (parts.lpszUrlPath && parts.dwUrlPathLength > 0) {
            resource.assign(parts.lpszUrlPath, parts.dwUrlPathLength);
        }
        if (parts.lpszExtraInfo && parts.dwExtraInfoLength > 0) {
            resource.append(parts.lpszExtraInfo, parts.dwExtraInfoLength);
        }
        HINTERNET connection = WinHttpConnect(session, host.c_str(), parts.nPort, 0);
        if (!connection) break;
        HINTERNET request = WinHttpOpenRequest(connection, L"GET", resource.c_str(), nullptr,
                                               WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
        if (!request) {
            WinHttpCloseHandle(connection);
            break;
        }
        WinHttpSetTimeouts(request, 15000, 15000, 30000, 30000);
        DWORD disableFeatures = WINHTTP_DISABLE_REDIRECTS;
        bool requestReady = WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &disableFeatures, sizeof(disableFeatures)) &&
                            WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) &&
                            WinHttpReceiveResponse(request, nullptr);
        DWORD status = 0;
        DWORD statusSize = sizeof(status);
        if (requestReady) {
            requestReady = WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                               WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize,
                                               WINHTTP_NO_HEADER_INDEX);
        }
        if (requestReady && status >= 300 && status <= 308 && redirectCount < 5) {
            DWORD locationSize = 0;
            WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, nullptr,
                                &locationSize, WINHTTP_NO_HEADER_INDEX);
            std::vector<wchar_t> location(locationSize / sizeof(wchar_t) + 1, L'\0');
            if (locationSize > 0 && WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX,
                                                        location.data(), &locationSize, WINHTTP_NO_HEADER_INDEX)) {
                wchar_t combined[32768] = {};
                DWORD combinedSize = (DWORD)std::size(combined);
                if (InternetCombineUrlW(currentUrl.c_str(), location.data(), combined, &combinedSize, 0)) {
                    currentUrl.assign(combined, combinedSize);
                    WinHttpCloseHandle(request);
                    WinHttpCloseHandle(connection);
                    continue;
                }
            }
        }
        if (requestReady && status == HTTP_STATUS_OK) {
            bool hasContentLength = false;
            uint64_t expectedContentLength = 0;
            wchar_t clBuf[64] = {};
            DWORD clSize = sizeof(clBuf);
            if (WinHttpQueryHeaders(request, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_HEADER_NAME_BY_INDEX,
                                    clBuf, &clSize, WINHTTP_NO_HEADER_INDEX)) {
                wchar_t* clEnd = nullptr;
                unsigned long long parsed = wcstoull(clBuf, &clEnd, 10);
                if (clEnd && clEnd != clBuf && (*clEnd == L'\0' || iswspace(*clEnd))) {
                    hasContentLength = true;
                    expectedContentLength = static_cast<uint64_t>(parsed);
                }
            }
            if (!hasContentLength || expectedContentLength <= kMaxIndexDownloadBytes) {
                HANDLE output = CreateFileW(destinationPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                                            FILE_ATTRIBUTE_NORMAL, nullptr);
                if (output != INVALID_HANDLE_VALUE) {
                    succeeded = true;
                    uint64_t totalWritten = 0;
                    BYTE buffer[64 * 1024];
                    while (true) {
                        DWORD available = 0;
                        if (!WinHttpQueryDataAvailable(request, &available)) { succeeded = false; break; }
                        if (available == 0) break;
                        DWORD read = 0;
                        DWORD chunk = (std::min)(available, (DWORD)sizeof(buffer));
                        if (!WinHttpReadData(request, buffer, chunk, &read)) { succeeded = false; break; }
                        if (read == 0) break;
                        if (totalWritten + static_cast<uint64_t>(read) > kMaxIndexDownloadBytes ||
                            (hasContentLength && totalWritten + static_cast<uint64_t>(read) > expectedContentLength)) {
                            succeeded = false;
                            break;
                        }
                        DWORD written = 0;
                        if (!WriteFile(output, buffer, read, &written, nullptr) || written != read) {
                            succeeded = false;
                            break;
                        }
                        totalWritten += static_cast<uint64_t>(written);
                    }
                    CloseHandle(output);
                    if (succeeded && hasContentLength && totalWritten != expectedContentLength) {
                        succeeded = false;
                    }
                }
            }
        }
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connection);
        break;
    }
    WinHttpCloseHandle(session);
    if (!succeeded) DeleteFileW(destinationPath);
    return succeeded;
}

// index.json を一時ファイルへダウンロードして検証し成功時のみ原子的置換する
static bool DownloadIndexJsonTo(const CatalogSourceConfig& source, std::string& outDownloadedJson) {
    if (source.url.empty() || source.cacheDir.empty()) return false;
    const std::wstring& dir = source.cacheDir;
    if (!EnsureDir(dir)) return false;

    const std::wstring finalPath = JoinPath(dir, L"index.json");
    wchar_t tmpName[96] = {};
    wsprintfW(tmpName, L"index.json.%lu.%lu.tmp", (unsigned long)GetCurrentProcessId(), (unsigned long)GetTickCount());
    const std::wstring tmpPath = JoinPath(dir, tmpName);
    DeleteFileW(tmpPath.c_str());

    ClearWinInetCacheEntryBestEffort(source.url.c_str());
    if (!DownloadFileHttps(source.url.c_str(), tmpPath.c_str())) {
        DeleteFileW(tmpPath.c_str());
        return false;
    }

    std::string raw;
    if (!ReadFileAll(tmpPath, raw) || raw.empty()) {
        DeleteFileW(tmpPath.c_str());
        return false;
    }
    // 最小限の構文確認 (先頭 '[' と末尾 ']') で部分応答や HTML エラーページを弾く
    size_t start = 0;
    SkipJsonBomAndSpace(raw, start);
    size_t end = raw.size();
    while (end > start && IsJsonSpace(raw[end - 1])) --end;
    if (start >= end || raw[start] != '[' || raw[end - 1] != ']') {
        DeleteFileW(tmpPath.c_str());
        return false;
    }

    if (!MoveFileExW(tmpPath.c_str(), finalPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(tmpPath.c_str());
        return false;
    }
    outDownloadedJson = std::move(raw);
    return true;
}

static std::wstring NormalizeDirForCompare(const std::wstring& raw) {
    std::wstring s = raw;
    for (wchar_t& ch : s) {
        if (ch == L'/') ch = L'\\';
        else ch = static_cast<wchar_t>(towlower(ch));
    }
    while (s.size() > 3 && s.back() == L'\\') s.pop_back();
    if (s.size() == 2 && s[1] == L':') s.push_back(L'\\');
    return s;
}

static std::wstring GetCurrentProcessDir() {
    std::wstring buf(MAX_PATH, L'\0');
    for (;;) {
        DWORD len = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
        if (len == 0) return L"";
        if (len < buf.size() - 1) {
            buf.resize(len);
            break;
        }
        if (buf.size() >= 32768) return L"";
        buf.resize(buf.size() * 2);
    }
    size_t slash = buf.find_last_of(L"/\\");
    return (slash == std::wstring::npos) ? L"" : buf.substr(0, slash);
}

static std::wstring SafeProfileIdSegment(const std::string& profileId) {
    std::string trimmed = TrimAscii(profileId);
    if (trimmed.empty()) return L"default";
    std::wstring out;
    out.reserve(trimmed.size());
    for (unsigned char c : trimmed) {
        if (std::isalnum(c) || c == '.' || c == '_' || c == '-') {
            out.push_back(static_cast<wchar_t>(c));
        } else {
            out.push_back(L'_');
        }
    }
    if (out.empty() || out == L"." || out == L"..") return L"default";
    return out;
}

static bool FindProfileIdForHostDirInJson(const std::string& json, const std::wstring& normalizedHostDir, std::wstring& outProfileSegment) {
    size_t i = 0;
    SkipJsonBomAndSpace(json, i);
    if (i >= json.size() || json[i] != '{') return false;
    ++i;
    SkipJsonSpace(json, i);
    if (i < json.size() && json[i] == '}') return false;
    while (i < json.size()) {
        SkipJsonSpace(json, i);
        std::string key;
        if (!ParseJsonString(json, i, key)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size() || json[i] != ':') return false;
        ++i;
        SkipJsonSpace(json, i);
        if (key == "aviutl2_profiles" && i < json.size() && json[i] == '[') {
            ++i;
            SkipJsonSpace(json, i);
            if (i < json.size() && json[i] == ']') return false;
            while (i < json.size()) {
                SkipJsonSpace(json, i);
                if (i < json.size() && json[i] == '{') {
                    ++i;
                    SkipJsonSpace(json, i);
                    std::string id;
                    std::string rootDir;
                    if (i < json.size() && json[i] == '}') {
                        ++i;
                    } else {
                        while (i < json.size()) {
                            SkipJsonSpace(json, i);
                            std::string field;
                            if (!ParseJsonString(json, i, field)) return false;
                            SkipJsonSpace(json, i);
                            if (i >= json.size() || json[i] != ':') return false;
                            ++i;
                            SkipJsonSpace(json, i);
                            if (field == "id" && i < json.size() && json[i] == '"') {
                                if (!ParseJsonString(json, i, id)) return false;
                            } else if ((field == "aviutl2Root" || field == "aviutl2_root") && i < json.size() && json[i] == '"') {
                                if (!ParseJsonString(json, i, rootDir)) return false;
                            } else {
                                if (!SkipJsonValue(json, i)) return false;
                            }
                            SkipJsonSpace(json, i);
                            if (i >= json.size()) return false;
                            if (json[i] == ',') { ++i; continue; }
                            if (json[i] == '}') { ++i; break; }
                            return false;
                        }
                    }
                    if (!id.empty() && !rootDir.empty() &&
                        NormalizeDirForCompare(U82W(rootDir)) == normalizedHostDir) {
                        outProfileSegment = SafeProfileIdSegment(id);
                        return true;
                    }
                } else {
                    if (!SkipJsonValue(json, i)) return false;
                }
                SkipJsonSpace(json, i);
                if (i >= json.size()) return false;
                if (json[i] == ',') { ++i; continue; }
                if (json[i] == ']') return false;
                return false;
            }
            return false;
        }
        if (!SkipJsonValue(json, i)) return false;
        SkipJsonSpace(json, i);
        if (i >= json.size()) return false;
        if (json[i] == ',') { ++i; continue; }
        if (json[i] == '}') return false;
        return false;
    }
    return false;
}

static std::wstring ResolveInstalledJsonPath(const std::wstring& root) {
    const std::wstring hostDir = NormalizeDirForCompare(GetCurrentProcessDir());
    if (!hostDir.empty()) {
        const wchar_t* candidates[2] = {L"custom-settings.json", L"settings.json"};
        for (const wchar_t* name : candidates) {
            std::string data;
            if (!ReadFileAll(JoinPath(root, name), data)) continue;
            std::wstring profileSeg;
            if (FindProfileIdForHostDirInJson(data, hostDir, profileSeg)) {
                std::wstring profilePath = JoinPath(root, L"installed-" + profileSeg + L".json");
                DWORD attr = GetFileAttributesW(profilePath.c_str());
                if (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY)) {
                    return profilePath;
                }
                break;
            }
        }
    }
    return JoinPath(root, L"installed.json");
}

// installed-{profile}.json (一致プロファイル優先) または installed.json を読み込み outJson (UTF-8) に格納
static bool LoadInstalledJson(std::string& outJson, bool& outNotFound) {
    outNotFound = false;
    const std::wstring root = GetAppCatalogRoot();
    if (root.empty()) return false;
    std::wstring path = ResolveInstalledJsonPath(root);
    DWORD err = ERROR_SUCCESS;
    if (ReadFileAll(path, outJson, &err)) return true;
    if (err == ERROR_FILE_NOT_FOUND || err == ERROR_PATH_NOT_FOUND) {
        outNotFound = true;
    }
    return false;
}

struct ParsedVersion {
    std::vector<unsigned long long> core;
    std::vector<std::wstring> prerelease;
    bool hasPrerelease = false;
};

static bool IsAllAsciiDigits(const std::wstring& s) {
    if (s.empty()) return false;
    for (wchar_t c : s) {
        if (c < L'0' || c > L'9') return false;
    }
    return true;
}

static std::wstring ToLowerAsciiW(const std::wstring& s) {
    std::wstring out = s;
    for (wchar_t& c : out) {
        if (c >= L'A' && c <= L'Z') c = static_cast<wchar_t>(c - L'A' + L'a');
    }
    return out;
}

static bool StartsWithPrereleaseTag(const std::wstring& lowered) {
    static const wchar_t* kTags[] = {L"alpha", L"beta", L"rc", L"pre", L"dev", L"preview", L"canary", L"nightly", L"test"};
    for (const wchar_t* tag : kTags) {
        const size_t len = wcslen(tag);
        if (lowered.size() >= len && lowered.compare(0, len, tag) == 0) {
            if (lowered.size() == len || !iswalpha(lowered[len])) return true;
        }
    }
    return false;
}

static bool ParseComparableVersion(const std::wstring& raw, ParsedVersion& out) {
    out = ParsedVersion{};
    size_t start = 0;
    size_t end = raw.size();
    while (start < end && iswspace(raw[start])) ++start;
    while (end > start && iswspace(raw[end - 1])) --end;
    if (start >= end) return false;

    std::wstring s = raw.substr(start, end - start);
    // SemVer ビルドメタデータ (+...) は優先度比較で無視する
    const size_t plusPos = s.find(L'+');
    if (plusPos != std::wstring::npos) {
        s.resize(plusPos);
    }
    if (s.empty()) return false;

    // 先頭のバージョン接頭辞 (v / ver / ver. / r) を除去
    const std::wstring lowered = ToLowerAsciiW(s);
    size_t pos = 0;
    if (lowered.size() >= 4 && lowered.compare(0, 4, L"ver.") == 0 && pos + 4 < s.size() && iswdigit(s[4])) {
        pos = 4;
    } else if (lowered.size() >= 3 && lowered.compare(0, 3, L"ver") == 0 && pos + 3 < s.size() && iswdigit(s[3])) {
        pos = 3;
    } else if ((lowered[0] == L'v' || lowered[0] == L'r') && s.size() > 1 && iswdigit(s[1])) {
        pos = 1;
    }
    if (pos >= s.size() || !iswdigit(s[pos])) return false;

    while (pos < s.size()) {
        if (!iswdigit(s[pos])) return false;
        size_t numEnd = pos;
        while (numEnd < s.size() && iswdigit(s[numEnd])) ++numEnd;
        const std::wstring numStr = s.substr(pos, numEnd - pos);
        wchar_t* parseEnd = nullptr;
        unsigned long long num = wcstoull(numStr.c_str(), &parseEnd, 10);
        if (!parseEnd || parseEnd == numStr.c_str()) return false;
        out.core.push_back(num);
        pos = numEnd;
        if (pos < s.size() && s[pos] == L'.') {
            if (pos + 1 < s.size() && iswdigit(s[pos + 1])) {
                ++pos;
                continue;
            }
            break;
        }
        break;
    }
    if (out.core.empty()) return false;
    if (pos >= s.size()) return true;

    // プレリリース部 (-rc1 / -beta.2 / beta1 / _rc1 / .rc1 等) を解析
    std::wstring suffix;
    if (s[pos] == L'-') {
        suffix = s.substr(pos + 1);
        if (suffix.empty()) return false;
    } else {
        size_t suffixStart = pos;
        if (s[suffixStart] == L'.' || s[suffixStart] == L'_' || iswspace(s[suffixStart])) {
            ++suffixStart;
        }
        if (suffixStart >= s.size()) return false;
        suffix = s.substr(suffixStart);
        if (!StartsWithPrereleaseTag(ToLowerAsciiW(suffix))) {
            return false;
        }
    }

    out.hasPrerelease = true;
    size_t i = 0;
    while (i < suffix.size()) {
        size_t sep = i;
        while (sep < suffix.size() && suffix[sep] != L'.' && suffix[sep] != L'-' && suffix[sep] != L'_') {
            ++sep;
        }
        if (sep > i) {
            out.prerelease.push_back(ToLowerAsciiW(suffix.substr(i, sep - i)));
        }
        i = (sep < suffix.size()) ? sep + 1 : sep;
    }
    return !out.prerelease.empty();
}

static int CompareAlphaNumIdentifier(const std::wstring& a, const std::wstring& b) {
    size_t ia = 0;
    size_t ib = 0;
    while (ia < a.size() && ib < b.size()) {
        const bool da = (a[ia] >= L'0' && a[ia] <= L'9');
        const bool db = (b[ib] >= L'0' && b[ib] <= L'9');
        if (da && db) {
            size_t ea = ia;
            size_t eb = ib;
            while (ea < a.size() && a[ea] >= L'0' && a[ea] <= L'9') ++ea;
            while (eb < b.size() && b[eb] >= L'0' && b[eb] <= L'9') ++eb;
            unsigned long long va = wcstoull(a.substr(ia, ea - ia).c_str(), nullptr, 10);
            unsigned long long vb = wcstoull(b.substr(ib, eb - ib).c_str(), nullptr, 10);
            if (va != vb) return va < vb ? -1 : 1;
            ia = ea;
            ib = eb;
        } else {
            if (a[ia] != b[ib]) return a[ia] < b[ib] ? -1 : 1;
            ++ia;
            ++ib;
        }
    }
    if (ia == a.size() && ib == b.size()) return 0;
    return ia == a.size() ? -1 : 1;
}

static int ComparePrereleaseIdentifier(const std::wstring& a, const std::wstring& b) {
    const bool aNum = IsAllAsciiDigits(a);
    const bool bNum = IsAllAsciiDigits(b);
    if (aNum && bNum) {
        unsigned long long av = wcstoull(a.c_str(), nullptr, 10);
        unsigned long long bv = wcstoull(b.c_str(), nullptr, 10);
        if (av != bv) return av < bv ? -1 : 1;
        return 0;
    }
    // SemVer 2.0.0: 数値識別子は英数字識別子より常に低い優先度
    if (aNum != bNum) return aNum ? -1 : 1;
    return CompareAlphaNumIdentifier(a, b);
}

static int CompareParsedVersion(const ParsedVersion& a, const ParsedVersion& b) {
    const size_t count = (std::max)(a.core.size(), b.core.size());
    for (size_t i = 0; i < count; ++i) {
        unsigned long long av = i < a.core.size() ? a.core[i] : 0;
        unsigned long long bv = i < b.core.size() ? b.core[i] : 0;
        if (av != bv) return av < bv ? -1 : 1;
    }
    // 同じコア数値部では安定版 (prerelease なし) が prerelease より新しい
    if (!a.hasPrerelease && !b.hasPrerelease) return 0;
    if (a.hasPrerelease != b.hasPrerelease) return a.hasPrerelease ? -1 : 1;

    const size_t preCount = (std::min)(a.prerelease.size(), b.prerelease.size());
    for (size_t i = 0; i < preCount; ++i) {
        int cmp = ComparePrereleaseIdentifier(a.prerelease[i], b.prerelease[i]);
        if (cmp != 0) return cmp;
    }
    if (a.prerelease.size() != b.prerelease.size()) {
        return a.prerelease.size() < b.prerelease.size() ? -1 : 1;
    }
    return 0;
}

static bool IsInstalledVersionUpToDate(const std::wstring& installed, const std::wstring& latest) {
    if (installed == latest) return true;
    ParsedVersion a;
    ParsedVersion b;
    if (!ParseComparableVersion(installed, a) || !ParseComparableVersion(latest, b)) {
        return false;
    }
    return CompareParsedVersion(a, b) >= 0;
}

static void ComputeUpdates() {
    const PluginLocale locale = ResolveConfiguredLocale();
    {
        ScopedSrwLock guard(g_StateLock);
        g_Locale = locale;
    }
    const LocalizedStrings& str = GetLocalizedStrings(locale);
    const CatalogSourceConfig source = ResolveCatalogSourceConfig(str);
    const std::wstring indexPath = source.cacheDir.empty() ? L"" : JoinPath(source.cacheDir, L"index.json");
    if (!source.error.empty()) {
        ScopedSrwLock guard(g_StateLock);
        g_Updates.clear();
        g_CheckStatus = UpdateCheckStatus::Failed;
        g_LastCacheTime.clear();
        g_CheckErrorDetail = source.error;
        return;
    }

    // 最新 index.json の取得を必須とし古いキャッシュで "更新なし" と誤表示しない
    std::string indexJson;
    if (!DownloadIndexJsonTo(source, indexJson)) {
        std::wstring cacheTime = indexPath.empty() ? L"" : FormatFileLastWriteLocalTime(indexPath);
        ScopedSrwLock guard(g_StateLock);
        g_Updates.clear();
        g_CheckStatus = UpdateCheckStatus::Failed;
        g_LastCacheTime = std::move(cacheTime);
        g_CheckErrorDetail = str.errCatalogFetchFailed;
        return;
    }

    std::string installedJson;
    bool installedNotFound = false;
    if (!LoadInstalledJson(installedJson, installedNotFound)) {
        ScopedSrwLock guard(g_StateLock);
        g_Updates.clear();
        if (installedNotFound) {
            g_CheckStatus = UpdateCheckStatus::UpToDate;
            g_LastCacheTime.clear();
            g_CheckErrorDetail.clear();
        } else {
            g_CheckStatus = UpdateCheckStatus::Failed;
            g_LastCacheTime.clear();
            g_CheckErrorDetail = str.errInstalledReadFailed;
        }
        return;
    }

    std::map<std::wstring, std::wstring> installed;
    if (!ParseInstalledJson(installedJson, installed)) {
        ScopedSrwLock guard(g_StateLock);
        g_Updates.clear();
        g_CheckStatus = UpdateCheckStatus::Failed;
        g_LastCacheTime.clear();
        g_CheckErrorDetail = str.errInstalledInvalid;
        return;
    }

    std::vector<std::wstring> idsWanted;
    idsWanted.reserve(installed.size());
    for (const auto& kv : installed) idsWanted.push_back(kv.first);

    std::map<std::wstring, std::wstring> latestMap;
    if (!ParseIndexLatestJsonFiltered(indexJson, idsWanted, latestMap)) {
        ScopedSrwLock guard(g_StateLock);
        g_Updates.clear();
        g_CheckStatus = UpdateCheckStatus::Failed;
        g_LastCacheTime.clear();
        g_CheckErrorDetail = str.errCatalogParseFailed;
        return;
    }

    // 4) 比較して更新があるものを抽出
    std::vector<UpdateEntry> result;
    for (const auto& kv : installed) {
        auto it = latestMap.find(kv.first);
        if (it == latestMap.end()) continue;
        if (!IsInstalledVersionUpToDate(kv.second, it->second)) {
            UpdateEntry e;
            e.id = kv.first;
            e.installed = kv.second;
            e.latest = it->second;
            result.push_back(std::move(e));
        }
    }

    ScopedSrwLock guard(g_StateLock);
    g_Updates = std::move(result);
    g_CheckStatus = g_Updates.empty() ? UpdateCheckStatus::UpToDate : UpdateCheckStatus::UpdateAvailable;
    g_LastCacheTime.clear();
    g_CheckErrorDetail.clear();
}

// ------------------------ メニュー操作 ------------------------

static bool HasUpdateItem(HMENU hMenu, UINT commandId) {
    const int count = GetMenuItemCount(hMenu);
    for (int i = 0; i < count; ++i) {
        MENUITEMINFOW mii{sizeof(mii)};
        mii.fMask = MIIM_ID;
        if (GetMenuItemInfoW(hMenu, i, TRUE, &mii)) {
            if (mii.wID == commandId) return true;
        }
    }
    return false;
}

static void ApplyUpdateLabel(HWND hWnd) {
    bool menuReady = false;
    bool checkRunning = false;
    UpdateCheckStatus status = UpdateCheckStatus::Pending;
    PluginLocale locale = PluginLocale::Ja;
    {
        ScopedSrwLock guard(g_StateLock);
        menuReady = g_MenuReady;
        checkRunning = g_CheckRunning;
        status = g_CheckStatus;
        locale = g_Locale;
    }
    if (!menuReady) return;

    HMENU hMenu = GetMenu(hWnd);
    if (!hMenu) return;
    EnsureMenuIcons(hWnd);
    const LocalizedStrings& str = GetLocalizedStrings(locale);

    if (!HasUpdateItem(hMenu, ID_MENU_UPDATE)) {
        if (!AppendMenuW(hMenu, MF_STRING | MF_ENABLED, ID_MENU_UPDATE, str.menuUpdate)) {
            return;
        }
    }
    if (!HasUpdateItem(hMenu, ID_MENU_RECHECK)) {
        AppendMenuW(hMenu, MF_STRING | MF_ENABLED, ID_MENU_RECHECK, str.menuRecheck);
    }

    MENUITEMINFOW mii{sizeof(mii)};
    mii.fMask = MIIM_STRING | MIIM_BITMAP;
    const wchar_t* label = str.menuUpdate;
    HBITMAP hBitmap = g_hBmpUpdateNone;
    if (status == UpdateCheckStatus::UpdateAvailable) {
        hBitmap = g_hBmpUpdateAvail;
    } else if (status == UpdateCheckStatus::Failed) {
        label = str.menuUpdateFailed;
        hBitmap = g_hBmpCheckFailed;
    }
    mii.dwTypeData = const_cast<wchar_t*>(label);
    mii.hbmpItem = hBitmap;
    SetMenuItemInfoW(hMenu, ID_MENU_UPDATE, FALSE, &mii);
    MENUITEMINFOW recheck{sizeof(recheck)};
    recheck.fMask = MIIM_STRING | MIIM_STATE;
    recheck.dwTypeData = const_cast<wchar_t*>(str.menuRecheck);
    recheck.fState = checkRunning ? MF_GRAYED : MF_ENABLED;
    SetMenuItemInfoW(hMenu, ID_MENU_RECHECK, FALSE, &recheck);
    DrawMenuBar(hWnd);
}

static void EnsureUpdateMenuIfReady(HWND hWnd) {
    ApplyUpdateLabel(hWnd);
}

// ------------------------ 一覧ダイアログ ------------------------
static std::wstring Trim(const std::wstring& s) {
    size_t a = 0, b = s.size();
    while (a < b && iswspace(s[a])) ++a;
    while (b > a && iswspace(s[b - 1])) --b;
    return s.substr(a, b - a);
}

static std::wstring StripQuotes(const std::wstring& s) {
    if (s.size() >= 2 && s.front() == L'"' && s.back() == L'"') {
        return s.substr(1, s.size() - 2);
    }
    return s;
}

static std::wstring ToLower(const std::wstring& s) {
    std::wstring t = s;
    std::transform(t.begin(), t.end(), t.begin(), towlower);
    return t;
}

static bool LaunchExternalNoConsole(const std::wstring& rawPath) {
    std::wstring path = StripQuotes(Trim(rawPath));
    if (path.empty()) return false;

    DWORD attr = GetFileAttributesW(path.c_str());
    if (attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY)) {
        HINSTANCE hr = ShellExecuteW(nullptr, L"open", path.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        return (INT_PTR)hr > 32;
    }

    std::wstring lower = ToLower(path);
    size_t dot = lower.find_last_of(L'.');
    std::wstring ext = (dot != std::wstring::npos) ? lower.substr(dot) : L"";

    std::wstring workDir;
    size_t slash = path.find_last_of(L"/\\");
    if (slash != std::wstring::npos) workDir = path.substr(0, slash);

    if (ext == L".exe") {
        STARTUPINFOW si{};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_SHOWNORMAL;
        PROCESS_INFORMATION pi{};
        BOOL ok = CreateProcessW(path.c_str(), nullptr, nullptr, nullptr, FALSE,
                                 CREATE_NO_WINDOW, nullptr,
                                 workDir.empty() ? nullptr : workDir.c_str(),
                                 &si, &pi);
        if (ok) {
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return true;
        }
        HINSTANCE hr = ShellExecuteW(nullptr, L"open", path.c_str(), nullptr, workDir.empty() ? nullptr : workDir.c_str(), SW_SHOWNORMAL);
        return (INT_PTR)hr > 32;
    } else if (ext == L".bat" || ext == L".cmd") {
        if (path.find_first_of(L"\"\r\n") != std::wstring::npos) return false;
        wchar_t comspec[MAX_PATH] = L"";
        DWORD n = GetEnvironmentVariableW(L"COMSPEC", comspec, MAX_PATH);
        std::wstring cmdExe = (n > 0 && n < MAX_PATH) ? std::wstring(comspec) : std::wstring(L"C:\\Windows\\System32\\cmd.exe");
        std::wstring cmdLine = L"\"" + cmdExe + L"\" /c \"" + path + L"\"";
        std::vector<wchar_t> cl(cmdLine.begin(), cmdLine.end());
        cl.push_back(L'\0');
        STARTUPINFOW si{};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
        PROCESS_INFORMATION pi{};
        BOOL ok = CreateProcessW(cmdExe.c_str(), cl.data(), nullptr, nullptr, FALSE,
                                 CREATE_NO_WINDOW, nullptr,
                                 workDir.empty() ? nullptr : workDir.c_str(),
                                 &si, &pi);
        if (ok) {
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return true;
        }
        return false;
    } else if (ext == L".ps1") {
        if (path.find_first_of(L"\"\r\n") != std::wstring::npos) return false;
        std::wstring ps = L"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
        std::wstring cmdLine = L"\"" + ps + L"\" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + path + L"\"";
        std::vector<wchar_t> cl(cmdLine.begin(), cmdLine.end());
        cl.push_back(L'\0');
        STARTUPINFOW si{};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
        PROCESS_INFORMATION pi{};
        BOOL ok = CreateProcessW(ps.c_str(), cl.data(), nullptr, nullptr, FALSE,
                                 CREATE_NO_WINDOW, nullptr,
                                 workDir.empty() ? nullptr : workDir.c_str(),
                                 &si, &pi);
        if (ok) {
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return true;
        }
        return false;
    } else {
        HINSTANCE hr = ShellExecuteW(nullptr, L"open", path.c_str(), nullptr, workDir.empty() ? nullptr : workDir.c_str(), SW_SHOWNORMAL);
        return (INT_PTR)hr > 32;
    }
}

// custom-settings.json -> settings.json の順で catalog_exe_path を読み取る
static int ReadCatalogExePath(std::wstring& outPath) {
    const std::wstring root = GetAppCatalogRoot();
    if (root.empty()) return 1;
    const wchar_t* candidates[2] = {L"custom-settings.json", L"settings.json"};
    bool anyFileRead = false;
    for (const wchar_t* name : candidates) {
        std::string data;
        if (!ReadFileAll(JoinPath(root, name), data)) continue;
        anyFileRead = true;
        std::string valUtf8;
        if (JsonFindString(data, "catalog_exe_path", valUtf8)) {
            std::wstring trimmed = Trim(U82W(valUtf8));
            if (!trimmed.empty()) {
                outPath = std::move(trimmed);
                return 0;
            }
        }
    }
    return anyFileRead ? 2 : 1;
}

static void InitListViewColumns(HWND hList, const LocalizedStrings& str) {
    const float s = GetUiScaleForHwnd(hList);
    LVCOLUMNW col{};
    col.mask = LVCF_TEXT | LVCF_WIDTH | LVCF_SUBITEM;
    col.pszText = const_cast<wchar_t*>(str.colPackageId);
    col.cx = ScalePx(300, s);
    col.iSubItem = 0;
    ListView_InsertColumn(hList, 0, &col);
    col.pszText = const_cast<wchar_t*>(str.colCurrentVersion);
    col.cx = ScalePx(165, s);
    col.iSubItem = 1;
    ListView_InsertColumn(hList, 1, &col);
    col.pszText = const_cast<wchar_t*>(str.colLatestVersion);
    col.cx = ScalePx(165, s);
    col.iSubItem = 2;
    ListView_InsertColumn(hList, 2, &col);
}

static void PopulateListView(HWND hList, const std::vector<UpdateEntry>& updates) {
    ListView_DeleteAllItems(hList);
    for (size_t i = 0; i < updates.size(); ++i) {
        const auto& e = updates[i];
        LVITEMW item{};
        item.mask = LVIF_TEXT;
        item.iItem = (int)i;
        item.pszText = const_cast<wchar_t*>(e.id.c_str());
        ListView_InsertItem(hList, &item);
        ListView_SetItemText(hList, (int)i, 1, const_cast<wchar_t*>(e.installed.c_str()));
        ListView_SetItemText(hList, (int)i, 2, const_cast<wchar_t*>(e.latest.c_str()));
    }
}

static void SetListViewColumnWidths(HWND hList, float s, int clientCX, int margin) {
    (void)s;
    if (!hList) return;
    int contentW = clientCX - (margin * 2) - 4;
    if (contentW < 60) contentW = 60;
    int w0 = (contentW * 55) / 100;
    int w12 = (contentW - w0) / 2;
    int w1 = w12;
    int w2 = contentW - w0 - w1;
    LVCOLUMNW col{};
    col.mask = LVCF_WIDTH;
    col.cx = w0;
    ListView_SetColumn(hList, 0, &col);
    col.cx = w1;
    ListView_SetColumn(hList, 1, &col);
    col.cx = w2;
    ListView_SetColumn(hList, 2, &col);
}

static HFONT g_hDlgFont = nullptr;
static bool g_hDlgFontOwned = false;

static HFONT CreateSystemMessageFont() {
    NONCLIENTMETRICSW ncm{};
    ncm.cbSize = sizeof(ncm);
    if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(ncm), &ncm, 0)) {
        HFONT h = CreateFontIndirectW(&ncm.lfMessageFont);
        if (h) {
            g_hDlgFontOwned = true;
            return h;
        }
    }
    g_hDlgFontOwned = false;
    return (HFONT)GetStockObject(DEFAULT_GUI_FONT);
}

static void CenterToParent(HWND hWnd, HWND hParent) {
    RECT rc{}, pr{};
    GetWindowRect(hWnd, &rc);
    int w = rc.right - rc.left;
    int h = rc.bottom - rc.top;
    if (hParent && GetWindowRect(hParent, &pr)) {
        int x = pr.left + ((pr.right - pr.left) - w) / 2;
        int y = pr.top + ((pr.bottom - pr.top) - h) / 2;
        SetWindowPos(hWnd, nullptr, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

static void AlignDWORD(std::vector<BYTE>& buf) {
    while ((buf.size() & 3) != 0) buf.push_back(0);
}

static void PushWORD(std::vector<BYTE>& buf, WORD v) {
    buf.push_back((BYTE)(v & 0xFF));
    buf.push_back((BYTE)((v >> 8) & 0xFF));
}

static void PushWStr(std::vector<BYTE>& buf, const wchar_t* s) {
    if (!s) {
        PushWORD(buf, 0);
        return;
    }
    while (*s) {
        PushWORD(buf, (WORD)*s++);
    }
    PushWORD(buf, 0);
}

static std::vector<BYTE> BuildUpdateDlgTemplate(const LocalizedStrings& str) {
    std::vector<BYTE> buf;
    buf.resize(sizeof(DLGTEMPLATE));
    DLGTEMPLATE* dt = (DLGTEMPLATE*)buf.data();
    dt->style = WS_CAPTION | WS_SYSMENU | DS_MODALFRAME;
    dt->dwExtendedStyle = 0;
    dt->cdit = 0;
    dt->x = 0;
    dt->y = 0;
    dt->cx = 320;
    dt->cy = 100;

    PushWORD(buf, 0);
    PushWORD(buf, 0);
    PushWStr(buf, str.dlgTitle);

    AlignDWORD(buf);
    return buf;
}

struct UpdateDialogParam {
    HWND hParent;
    const std::vector<UpdateEntry>* updates;
    PluginLocale locale;
};

static INT_PTR CALLBACK UpdateDlgProc(HWND hWnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    static HWND s_hList = nullptr;
    static PluginLocale s_Locale = PluginLocale::Ja;
    switch (msg) {
        case WM_INITDIALOG: {
            const auto* param = reinterpret_cast<const UpdateDialogParam*>(lParam);
            s_Locale = param ? param->locale : PluginLocale::Ja;
            const LocalizedStrings& str = GetLocalizedStrings(s_Locale);
            RECT rc{};
            GetClientRect(hWnd, &rc);
            int cx = rc.right - rc.left;
            int cy = rc.bottom - rc.top;
            const float s = GetUiScaleForHwnd(hWnd);
            INITCOMMONCONTROLSEX icc{sizeof(icc), ICC_LISTVIEW_CLASSES};
            InitCommonControlsEx(&icc);
            const int margin = ScalePx(8, s);
            const int spacing = ScalePx(8, s);
            const int btnH = ScalePx(32, s);
            const int closeW = ScalePx(96, s);
            const int minLaunchW = ScalePx(120, s);
            s_hList = CreateWindowExW(WS_EX_CLIENTEDGE, WC_LISTVIEWW, L"",
                                      WS_CHILD | WS_VISIBLE | LVS_REPORT | LVS_SINGLESEL | LVS_SHOWSELALWAYS,
                                      margin, margin, cx - (margin * 2), cy - (margin * 3) - btnH, hWnd, (HMENU)(INT_PTR)IDC_LISTVIEW, g_hInst, nullptr);
            ListView_SetExtendedListViewStyle(s_hList, LVS_EX_FULLROWSELECT | LVS_EX_GRIDLINES | LVS_EX_DOUBLEBUFFER);
            InitListViewColumns(s_hList, str);
            if (param && param->updates) {
                PopulateListView(s_hList, *param->updates);
            }
            int launchX = margin;
            int launchW = cx - margin - spacing - closeW - margin;
            if (launchW < minLaunchW) launchW = minLaunchW;
            HWND hBtn = CreateWindowExW(0, L"BUTTON", str.btnLaunch,
                                        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
                                        launchX, cy - margin - btnH, launchW, btnH, hWnd, (HMENU)(INT_PTR)IDC_BTN_LAUNCH, g_hInst, nullptr);
            CreateWindowExW(0, L"BUTTON", str.btnClose,
                            WS_CHILD | WS_VISIBLE | WS_TABSTOP,
                            cx - margin - closeW, cy - margin - btnH, closeW, btnH, hWnd, (HMENU)IDCANCEL, g_hInst, nullptr);

            HFONT hFont = (HFONT)SendMessageW(hWnd, WM_GETFONT, 0, 0);
            if (!hFont) {
                if (!g_hDlgFont) g_hDlgFont = CreateSystemMessageFont();
                hFont = g_hDlgFont;
            }
            if (hFont) {
                SendMessageW(s_hList, WM_SETFONT, (WPARAM)hFont, TRUE);
                SendMessageW(hBtn, WM_SETFONT, (WPARAM)hFont, TRUE);
                SendMessageW(GetDlgItem(hWnd, IDCANCEL), WM_SETFONT, (WPARAM)hFont, TRUE);
            }

            SetListViewColumnWidths(s_hList, s, cx, margin);

            int minClientW = margin + minLaunchW + spacing + closeW + margin;
            int maxClientW = ScalePx(380, s);
            int minListH = ScalePx(180, s);
            int minClientH = margin + minListH + margin + btnH + margin;
            int desiredClientW = cx;
            if (desiredClientW < minClientW) desiredClientW = minClientW;
            if (desiredClientW > maxClientW) desiredClientW = maxClientW;
            int desiredClientH = (cy < minClientH) ? minClientH : cy;
            if (desiredClientW != cx || desiredClientH != cy) {
                RECT adj{0, 0, desiredClientW, desiredClientH};
                DWORD style = (DWORD)GetWindowLongPtrW(hWnd, GWL_STYLE);
                DWORD exStyle = (DWORD)GetWindowLongPtrW(hWnd, GWL_EXSTYLE);
                AdjustWindowRectEx(&adj, style, FALSE, exStyle);
                int newW = adj.right - adj.left;
                int newH = adj.bottom - adj.top;
                SetWindowPos(hWnd, nullptr, 0, 0, newW, newH, SWP_NOMOVE | SWP_NOZORDER);
                GetClientRect(hWnd, &rc);
                cx = rc.right - rc.left;
                SetListViewColumnWidths(s_hList, s, cx, margin);
            }

            CenterToParent(hWnd, param ? param->hParent : nullptr);
            return TRUE;
        }
        case WM_SIZE: {
            RECT rc{};
            GetClientRect(hWnd, &rc);
            int cx = rc.right - rc.left;
            int cy = rc.bottom - rc.top;
            const float s = GetUiScaleForHwnd(hWnd);
            const int margin = ScalePx(8, s);
            const int spacing = ScalePx(8, s);
            const int btnH = ScalePx(32, s);
            const int closeW = ScalePx(96, s);
            const int minLaunchW = ScalePx(120, s);
            if (s_hList) {
                MoveWindow(s_hList, margin, margin, cx - (margin * 2), cy - (margin * 3) - btnH, TRUE);
                SetListViewColumnWidths(s_hList, s, cx, margin);
            }
            int launchX = margin;
            int launchW = cx - margin - spacing - closeW - margin;
            if (launchW < minLaunchW) launchW = minLaunchW;
            MoveWindow(GetDlgItem(hWnd, IDC_BTN_LAUNCH), launchX, cy - margin - btnH, launchW, btnH, TRUE);
            MoveWindow(GetDlgItem(hWnd, IDCANCEL), cx - margin - closeW, cy - margin - btnH, closeW, btnH, TRUE);
            return TRUE;
        }
        case WM_DPICHANGED: {
            if (lParam) {
                RECT* prc = (RECT*)lParam;
                const float s = GetScaleForHwnd(hWnd);
                int suggestedW = prc->right - prc->left;
                int suggestedH = prc->bottom - prc->top;
                int maxClientW = ScalePx(380, s);
                RECT clientRect{0, 0, maxClientW, 100};
                DWORD style = (DWORD)GetWindowLongPtrW(hWnd, GWL_STYLE);
                DWORD exStyle = (DWORD)GetWindowLongPtrW(hWnd, GWL_EXSTYLE);
                AdjustWindowRectEx(&clientRect, style, FALSE, exStyle);
                int maxWindowW = clientRect.right - clientRect.left;
                if (suggestedW > maxWindowW) suggestedW = maxWindowW;
                SetWindowPos(hWnd, nullptr, prc->left, prc->top,
                             suggestedW, suggestedH,
                             SWP_NOZORDER | SWP_NOACTIVATE);
            }
            HFONT hFont = (HFONT)SendMessageW(hWnd, WM_GETFONT, 0, 0);
            if (!hFont) {
                if (!g_hDlgFont) g_hDlgFont = CreateSystemMessageFont();
                hFont = g_hDlgFont;
            }
            if (hFont) {
                if (s_hList) SendMessageW(s_hList, WM_SETFONT, (WPARAM)hFont, TRUE);
                HWND hBtn1 = GetDlgItem(hWnd, IDC_BTN_LAUNCH);
                if (hBtn1) SendMessageW(hBtn1, WM_SETFONT, (WPARAM)hFont, TRUE);
                HWND hBtn2 = GetDlgItem(hWnd, IDCANCEL);
                if (hBtn2) SendMessageW(hBtn2, WM_SETFONT, (WPARAM)hFont, TRUE);
            }
            const float s = GetUiScaleForHwnd(hWnd);
            RECT rc{};
            GetClientRect(hWnd, &rc);
            int cx = rc.right - rc.left;
            const int margin = ScalePx(8, s);
            SetListViewColumnWidths(s_hList, s, cx, margin);
            return TRUE;
        }
        case WM_COMMAND:
            switch (LOWORD(wParam)) {
                case IDC_BTN_LAUNCH: {
                    const LocalizedStrings& str = GetLocalizedStrings(s_Locale);
                    std::wstring exePath;
                    int rc = ReadCatalogExePath(exePath);
                    if (rc == 1) {
                        MessageBoxW(hWnd, str.errSettingsMissing, str.launchErrorTitle, MB_OK | MB_ICONERROR | MB_TOPMOST);
                    } else if (rc == 2) {
                        MessageBoxW(hWnd, str.errExePathMissing, str.launchErrorTitle, MB_OK | MB_ICONERROR | MB_TOPMOST);
                    } else {
                        if (!LaunchExternalNoConsole(exePath)) {
                            MessageBoxW(hWnd, str.errLaunchFailed, str.launchErrorTitle, MB_OK | MB_ICONERROR | MB_TOPMOST);
                        }
                    }
                    return TRUE;
                }
                case IDCANCEL:
                    EndDialog(hWnd, IDOK);
                    return TRUE;
            }
            break;
        case WM_CLOSE:
            EndDialog(hWnd, IDOK);
            return TRUE;
    }
    return FALSE;
}

static void ShowUpdatesDialog(HWND hParent) {
    UpdateCheckStatus status = UpdateCheckStatus::Pending;
    PluginLocale locale = PluginLocale::Ja;
    std::vector<UpdateEntry> updatesSnapshot;
    std::wstring cacheTimeSnapshot;
    std::wstring errorDetailSnapshot;
    {
        ScopedSrwLock guard(g_StateLock);
        status = g_CheckStatus;
        locale = g_Locale;
        updatesSnapshot = g_Updates;
        cacheTimeSnapshot = g_LastCacheTime;
        errorDetailSnapshot = g_CheckErrorDetail;
    }
    const LocalizedStrings& str = GetLocalizedStrings(locale);

    if (status == UpdateCheckStatus::Failed) {
        std::wstring msg = str.msgCheckFailedHeader;
        if (!errorDetailSnapshot.empty()) {
            msg += errorDetailSnapshot + L"\n";
        }
        msg += str.msgCheckFailedHint;
        if (!cacheTimeSnapshot.empty()) {
            msg += std::wstring(str.msgCacheTimePrefix) + cacheTimeSnapshot + str.msgCacheTimeSuffix;
        }
        MessageBoxW(hParent, msg.c_str(), str.appName, MB_OK | MB_ICONWARNING | MB_SETFOREGROUND);
        return;
    }

    if (updatesSnapshot.empty()) {
        MessageBoxW(hParent, str.msgNoUpdates, str.appName, MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND);
        return;
    }

    auto tmpl = BuildUpdateDlgTemplate(str);
    UpdateDialogParam param{hParent, &updatesSnapshot, locale};
    DialogBoxIndirectParamW(g_hInst, (LPCDLGTEMPLATE)tmpl.data(), hParent, UpdateDlgProc, (LPARAM)&param);
}

// ------------------- メインウィンドウのメニュー更新フック ---------------------
static void StartUpdateCheck();
static LRESULT CALLBACK HookedWndProc(HWND hWnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_INITMENU:
        case WM_ENTERMENULOOP:
            EnsureUpdateMenuIfReady(hWnd);
            break;
        case WM_COMMAND:
            if (LOWORD(wParam) == ID_MENU_UPDATE) {
                ShowUpdatesDialog(hWnd);
                return 0;
            }
            if (LOWORD(wParam) == ID_MENU_RECHECK) {
                StartUpdateCheck();
                return 0;
            }
            break;
        case WM_DPICHANGED:
            ApplyUpdateLabel(hWnd);
            break;
        case WM_APP_APPLY_MENU:
            EnsureUpdateMenuIfReady(hWnd);
            return 0;
        case WM_NCDESTROY: {
            ScopedSrwLock guard(g_StateLock);
            if (g_MainWnd == hWnd) g_MainWnd = nullptr;
            break;
        }
    }
    WNDPROC orig = g_OrigWndProc.load(std::memory_order_acquire);
    return orig ? CallWindowProcW(orig, hWnd, msg, wParam, lParam) : DefWindowProcW(hWnd, msg, wParam, lParam);
}

static void StartUpdateCheck() {
    {
        ScopedSrwLock guard(g_StateLock);
        if (g_CheckRunning || g_Stopping.load(std::memory_order_relaxed)) return;
        g_CheckRunning = true;
    }
    HANDLE thread = CreateThread(nullptr, 0, WorkerThread, nullptr, 0, nullptr);
    if (thread) {
        CloseHandle(thread);
    } else {
        ScopedSrwLock guard(g_StateLock);
        g_CheckRunning = false;
    }
}

static BOOL CALLBACK EnumWindowsProc(HWND hwnd, LPARAM lParam) {
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid == GetCurrentProcessId() && IsWindowVisible(hwnd) && GetMenu(hwnd)) {
        *(HWND*)lParam = hwnd;
        return FALSE;
    }
    return TRUE;
}

static DWORD WINAPI InjectorThread(LPVOID) {
    for (int i = 0; i < 600 && !g_Stopping.load(std::memory_order_relaxed); ++i) {
        HWND found = nullptr;
        EnumWindows(EnumWindowsProc, (LPARAM)&found);
        if (found) {
            bool ready = false;
            WNDPROC current = (WNDPROC)GetWindowLongPtrW(found, GWLP_WNDPROC);
            if (current && current != HookedWndProc) {
                g_OrigWndProc.store(current, std::memory_order_release);
                WNDPROC actualPrev = (WNDPROC)SetWindowLongPtrW(found, GWLP_WNDPROC, (LONG_PTR)HookedWndProc);
                if (actualPrev && actualPrev != HookedWndProc) {
                    g_OrigWndProc.store(actualPrev, std::memory_order_release);
                }
                if (actualPrev) {
                    ScopedSrwLock guard(g_StateLock);
                    g_MainWnd = found;
                    ready = g_MenuReady;
                }
            }
            if (ready) PostMessageW(found, WM_APP_APPLY_MENU, 0, 0);
            break;
        }
        Sleep(100);
    }
    return 0;
}

static DWORD WINAPI WorkerThread(LPVOID) {
    ComputeUpdates();
    {
        ScopedSrwLock guard(g_StateLock);
        g_CheckRunning = false;
    }
    HWND targetWnd = nullptr;
    {
        ScopedSrwLock guard(g_StateLock);
        g_MenuReady = true;
        targetWnd = g_MainWnd;
    }
    if (targetWnd && IsWindow(targetWnd)) PostMessageW(targetWnd, WM_APP_APPLY_MENU, 0, 0);
    return 0;
}

#ifndef UPDATE_CHECKER_UNIT_TEST
// ------------------------ 入力プラグイン スタブ ------------------------
static INPUT_PLUGIN_TABLE s_table = {
    INPUT_PLUGIN_TABLE::FLAG_VIDEO | INPUT_PLUGIN_TABLE::FLAG_AUDIO,
    L"AviUtl2 カタログ",                   // プラグインの名前
    L"*.*",                                // 入力ファイルフィルタ
    L"AviUtl2 カタログ UpdateChecker v4",
};

static void EnsurePluginStarted() {
    if (g_PluginStarted.exchange(true, std::memory_order_acq_rel)) return;
    // バックグラウンドスレッドやサブクラスフック稼働中の動的アンロード (FreeLibrary) によるクラッシュを防ぐ
    HMODULE pinned = nullptr;
    GetModuleHandleExW(
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
        reinterpret_cast<LPCWSTR>(&EnsurePluginStarted),
        &pinned);
    HANDLE h1 = CreateThread(nullptr, 0, InjectorThread, nullptr, 0, nullptr);
    if (h1) CloseHandle(h1);
    StartUpdateCheck();
}

EXTERN_C __declspec(dllexport) INPUT_PLUGIN_TABLE* GetInputPluginTable(void) {
    EnsurePluginStarted();
    return &s_table;
}

// ------------------------ DLL エントリ ------------------------
BOOL WINAPI DllMain(HINSTANCE hinstDLL, DWORD fdwReason, LPVOID lpvReserved) {
    switch (fdwReason) {
        case DLL_PROCESS_ATTACH: {
            g_hInst = hinstDLL;
            DisableThreadLibraryCalls(hinstDLL);
            break;
        }

        case DLL_PROCESS_DETACH: {
            if (lpvReserved == nullptr) {
                g_Stopping.store(true, std::memory_order_release);
                HWND mainWnd = nullptr;
                WNDPROC origProc = g_OrigWndProc.exchange(nullptr, std::memory_order_acq_rel);
                {
                    ScopedSrwLock guard(g_StateLock);
                    mainWnd = g_MainWnd;
                    g_MainWnd = nullptr;
                }
                if (mainWnd && origProc && IsWindow(mainWnd)) {
                    SetWindowLongPtrW(mainWnd, GWLP_WNDPROC, (LONG_PTR)origProc);
                }
                if (g_hDlgFont && g_hDlgFontOwned) {
                    DeleteObject(g_hDlgFont);
                    g_hDlgFont = nullptr;
                    g_hDlgFontOwned = false;
                }
                CleanupMenuIcons();
            }
            break;
        }
    }
    return TRUE;
}
#endif
