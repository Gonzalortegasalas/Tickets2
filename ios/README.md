# Tickets2 para iPhone

Abre `ios/Tickets2.xcodeproj` en Xcode 26 o posterior. El proyecto incluye la interfaz del repositorio y usa el servicio de Tickets2 en Cloudflare. Xcode descarga Capacitor 8.7.2 y las bibliotecas de exportación durante la primera compilación. El destino mínimo es iOS 16.

## Prueba en tu iPhone desde una Mac

1. Agrega tu cuenta Apple en **Xcode → Settings → Accounts**.
2. Selecciona el proyecto **Tickets2** y el target **Tickets2**. En **Signing & Capabilities**, selecciona tu equipo. El identificador inicial es `com.gonzalortegasalas.tickets2`.
3. Conecta y desbloquea el iPhone, confía en la Mac y activa el modo de desarrollador si el teléfono lo solicita.
4. Elige tu iPhone en la barra superior de Xcode y pulsa **Run** (▶).

## Primera beta interna por TestFlight

Con una membresía activa de Apple Developer, selecciona ese equipo en Xcode y utiliza el mismo identificador en el registro de Tickets2 en App Store Connect. Si otra cuenta registró ese identificador, elige uno disponible.
Elige **Any iOS Device → Product → Archive**. En Organizer selecciona **Distribute App → TestFlight Internal Only**. Después del procesamiento, agrega la compilación y tu usuario a un grupo de pruebas internas en App Store Connect y acepta la invitación en TestFlight. Incrementa el número de compilación para cada subida.

## Qué comprobar

- En **Estacionamientos**, selecciona dos capturas en orden inverso y compara las horas con Fotos. Con permiso de fototeca, se utiliza la fecha de creación registrada en Fotos. Sin acceso a esa fecha, se leen los metadatos del archivo y se muestra un aviso si faltan. Cancela una selección para comprobar que se conserva la anterior.
- En **Millas**, selecciona una fecha de trayecto y confirma que se respeta. Abre un ticket desde el historial y prueba **Exportar ZIP semanal → Guardar en Archivos**. Las imágenes de evidencia se conservan en el dispositivo y la instalación donde se registraron.
- Las pruebas automáticas en GitHub compilan para un simulador y preparan un archivo para dispositivo sin firmar. El simulador de pruebas usa una dirección de servicio inactiva para proteger los registros reales.
