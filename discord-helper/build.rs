// Gives the .exe Spindle's icon in Explorer and the taskbar's notification area settings.
fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/icon.ico");
        res.set("FileDescription", "Spindle Discord status");
        res.set("ProductName", "Spindle Discord status");
        let _ = res.compile();
    }
}
