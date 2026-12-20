# Lector local de LedgerHarbour

Desde esta carpeta, con Node 24, ejecuta `npm ci` y `npm run check`. El segundo comando comprueba el código, corre las pruebas con datos sintéticos y genera el ejecutable.

- `node dist/lh-reader.mjs inspect archivo.pdf` cuenta las páginas y las que tienen texto utilizable. Trabaja en memoria, con un máximo de 10 MiB y 20 páginas. Las páginas giradas se reservan para lectura por imagen.
- `node dist/lh-reader.mjs check-config config.example.json` valida el formato de la configuración sin abrir conexiones ni leer el token. Las rutas relativas parten de la carpeta del JSON.

El ejemplo presupone un servidor de inferencia local gestionado por separado. Los umbrales de rendimiento quedan pendientes de medición. La integración con la cola y el arranque automático siguen pendientes.

El contrato procede de `../src/modules/worker/contract.ts`. Tras editarlo, ejecuta `node scripts/sync-contract.mjs` desde esta carpeta.

## Facturas y extractos en Windows

Abre `Lector.cmd` en la carpeta del lector ya compilado. Elige factura o extracto y después el modo. Arrastra el PDF o JPEG a la ventana y pulsa Intro. El lanzador usa Node 24, el ejecutable de LM Studio en la ubicación estándar y Qwen4 IQ3_S de AtomicChat registrado con visión. Si el servidor local de LM Studio está apagado lo inicia en 127.0.0.1, puerto 1234. Comprueba la escucha local, carga una instancia con identificador aleatorio y la libera al acabar la inferencia. El servidor queda disponible. El adaptador Repair LoRA es independiente y el lanzador no lo aplica.

- **Solo local**. El lector transcribe el documento y propone las categorías con el modelo local. No se genera ningún paquete para compartir.
- **Revisar conceptos con ChatGPT**. El modelo local transcribe el documento y resume cada fila con un término de una lista cerrada. Comprueba el bloque que empieza en `Choose one expense category` y termina en la lista de referencias. Si aceptas compartirlo, copia solo ese bloque en un chat nuevo, preferiblemente temporal, y elige el modelo de tu suscripción. Copia la respuesta JSON en una sola línea y pégala en la ventana del lector. Puedes cancelar con Ctrl+C. No hay envío automático, acceso a la sesión de ChatGPT ni clave de API.

El segundo modo comparte el número y orden de filas, sus conceptos generales y referencias aleatorias válidas para esa ejecución. Los conceptos pueden revelar actividad comercial. Si eso es sensible usa el modo local. Las referencias son seudónimos. Su relación con las filas vive en memoria y se pierde al cerrar la ventana. Si cancelas, empieza de nuevo. El programa exige una respuesta por referencia, acepta únicamente las categorías estándar y una marca de revisión, y rechaza campos extra. ChatGPT no puede corregir la transcripción porque no recibe el original. No compartas originales, capturas de la ventana completa, archivos de salida ni registros.

El borrador se guarda **en texto claro** bajo `%LOCALAPPDATA%\LedgerHarbour\Borradores` en Windows. La ruta aparece al terminar. Restringe el acceso a esa carpeta. El campo `output` conserva la lectura local con el contrato de LedgerHarbour, incluidos importes e identificadores. Cada propuesta señala su fila mediante una ruta JSON relativa a `output`. El estado es `pending_review`. Revisa el resultado frente al original antes de usarlo. No se guarda en la base de datos ni se generan asientos. El contrato permite 20 líneas por factura. El intercambio con ChatGPT acepta hasta 500 filas por documento.

### Línea de comandos

Para otro servidor local compatible con el protocolo de chat de OpenAI, configura `roles.reader` en una copia de `config.example.json`. Guarda los borradores fuera del repositorio y usa un archivo de salida nuevo. Ejemplos desde la carpeta del lector en PowerShell:

```powershell
node dist/lh-reader.mjs read invoice config.json factura.pdf "$env:LOCALAPPDATA\borrador-factura.json"
node dist/lh-reader.mjs read statement config.json extracto.pdf "$env:LOCALAPPDATA\borrador-extracto.json" --chatgpt
```

Usa un motor local de confianza sin reenvío a proveedores externos. El motor recibe el documento sin ocultar y puede tener sus propios registros. La configuración del lector limita la conexión al equipo local y rechaza redirecciones.
