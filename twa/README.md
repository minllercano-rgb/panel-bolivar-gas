# APK de la app de clientes

Envoltura TWA (Trusted Web Activity) de la app publicada en
https://minllercano-rgb.github.io/panel-bolivar-gas/app/

- Se compila en GitHub Actions con `.github/workflows/apk.yml` (botón "Run workflow").
- La llave de firma no está en el repositorio: viene de los secretos del repo
  (`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_PASSWORD`), alias `bolivar-gas`.
- El APK queda adjunto en la release `apk-<número>`.
- La app dentro del APK es la web publicada: se actualiza sola al recargar, no hace
  falta compilar un APK nuevo salvo que cambie el nombre, el icono o la firma.
