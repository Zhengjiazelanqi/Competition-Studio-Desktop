"""Place only our explicitly supplied Electron HWND behind other windows during tests."""
import ctypes,sys
from ctypes import wintypes as w
if sys.platform=='win32':
    user=ctypes.WinDLL('user32',use_last_error=True)
    user.SetWindowPos.argtypes=[w.HWND,w.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,w.UINT]
    user.SetWindowPos.restype=w.BOOL
    # NOSIZE | NOMOVE | NOACTIVATE | ASYNCWINDOWPOS. HWND_BOTTOM = 1.
    user.SetWindowPos(int(sys.argv[1]),1,0,0,0,0,0x0001|0x0002|0x0010|0x4000)
