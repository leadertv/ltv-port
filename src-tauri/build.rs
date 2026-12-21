// Recent MinGW GCC also links default-manifest.o, duplicating resource 1.
// Override only this target's endfile spec. Keep the toolchain itself untouched.
fn mingw_manifest() {
    let linker = std::env::var_os("RUSTC_LINKER").unwrap_or_else(|| "gcc".into());
    let Ok(result) = std::process::Command::new(linker)
        .arg("-dumpspecs")
        .output()
    else {
        return;
    };
    let spec = String::from_utf8_lossy(&result.stdout);
    let mut lines = spec.lines();
    if !lines.any(|x| x == "*endfile:") {
        return;
    }
    let line = lines.next().unwrap_or_default();
    const DEFAULT: &str = "%{!shared:%:if-exists(default-manifest.o%s)}";
    if line.contains(DEFAULT) {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("port.specs");
        std::fs::write(
            &out,
            format!("*endfile:\n{}\n\n", line.replace(DEFAULT, "")),
        )
        .unwrap();
        println!("cargo:rustc-link-arg=-specs={}", out.display());
    }
}

fn main() {
    if std::env::var("TARGET").as_deref() == Ok("x86_64-pc-windows-gnu") {
        mingw_manifest();
    }
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap();
}
