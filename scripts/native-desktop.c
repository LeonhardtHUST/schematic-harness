// A private, never-activated Windows desktop for a disposable release copy.
// The job is the only process group we own. Closing stdin stops the group.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>

static BOOL isolated(HDESK desk) {
    HDESK input = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    WCHAR actual[256], other[256];
    DWORD size;
    BOOL ok = input &&
        GetUserObjectInformationW(input, UOI_NAME, actual, sizeof actual, &size) &&
        GetUserObjectInformationW(desk, UOI_NAME, other, sizeof other, &size) &&
        _wcsicmp(actual, other) != 0;
    if (input) CloseDesktop(input);
    return ok;
}

static BOOL CALLBACK findWindow(HWND window, LPARAM context) {
    DWORD pid;
    WCHAR cls[128];
    GetWindowThreadProcessId(window, &pid);
    DWORD *wanted = (DWORD *)context;
    if (pid == *wanted && GetClassNameW(window, cls, 128) &&
        wcsncmp(cls, L"Chrome_WidgetWin", 16) == 0) {
        *wanted = 0;
        return FALSE;
    }
    return TRUE;
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command, int show) {
    (void)instance; (void)previous; (void)show;
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    WCHAR name[64];
    swprintf(name, 64, L"schematic-harness-%lu-%llu", GetCurrentProcessId(), GetTickCount64());
    HDESK desk = CreateDesktopW(name, NULL, NULL, 0,
        DESKTOP_CREATEWINDOW | DESKTOP_READOBJECTS | DESKTOP_ENUMERATE, NULL);
    if (!desk || !isolated(desk)) return 2;
    if (wcscmp(command, L"--probe") == 0) return !CloseDesktop(desk);

    HANDLE job = CreateJobObjectW(NULL, NULL);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits))
        return 3;
    STARTUPINFOW startup = {0};
    startup.cb = sizeof startup;
    startup.lpDesktop = name;
    startup.dwFlags = STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION child = {0};
    WCHAR exe[MAX_PATH];
#ifdef SIYUAN_DESKTOP
    DWORD length = GetFullPathNameW(L"SiYuan.exe", MAX_PATH, exe, NULL);
#else
    DWORD length = GetFullPathNameW(L"DeepSeek Harness.exe", MAX_PATH, exe, NULL);
#endif
    if (!length || length >= MAX_PATH || !CreateProcessW(exe, command, NULL, NULL, FALSE,
            CREATE_SUSPENDED | CREATE_NO_WINDOW, NULL, NULL, &startup, &child)) return 4;
    if (!AssignProcessToJobObject(job, child.hProcess)) {
        TerminateProcess(child.hProcess, 1);
        return 5;
    }
    if (ResumeThread(child.hThread) == (DWORD)-1) return 6;
    CloseHandle(child.hThread);
    HANDLE control = GetStdHandle(STD_INPUT_HANDLE);
    BOOL ready = FALSE;
    DWORD count;
    int status = 7;
    while (WaitForSingleObject(child.hProcess, 100) == WAIT_TIMEOUT) {
        if (!isolated(desk)) {
            status = 12;
            break;
        }
        if (!PeekNamedPipe(control, NULL, 0, NULL, &count, NULL) || count > 0) {
            status = ready ? 0 : 8;
            break;
        }
        if (!ready) {
            DWORD pid = child.dwProcessId;
            EnumDesktopWindows(desk, findWindow, (LPARAM)&pid);
            if (!pid) {
                if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "ready\n", 6, &count, NULL)) return 9;
                ready = TRUE;
            }
        }
    }
    TerminateJobObject(job, 0);
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info;
    for (int n = 0; n < 200; ++n) {
        if (!QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &info, sizeof info, NULL))
            return 10;
        if (!info.ActiveProcesses) break;
        Sleep(50);
    }
    CloseHandle(child.hProcess);
    CloseHandle(job);
    if (info.ActiveProcesses || !isolated(desk) || !CloseDesktop(desk)) return 11;
    return status;
}
