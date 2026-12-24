# Repaso de subir, revisar y el resto de pantallas, 2026-12-24

Segunda pasada sobre el diseño de `../2026-12-22`. Se usó la app entera a 390 y 1280 px, en español y en inglés, con negocios inventados: uno vacío en su primer día y uno grande (400 facturas, 1.500 movimientos, 93 pendientes).

## Lo que fallaba

1. **Una tanda de papeles se cortaba.** De 40 archivos se subían 10 y se mandaban a leer 5.
2. **Cada papel ocupaba una tarjeta** de 298 px con avisos fijos; cuatro fotos eran 1.978 px y 16 acciones.
3. **«Aprobar» se apagaba** mientras la app hacía otras cosas, hasta 40 segundos, sin decir por qué.
4. **Un importe escrito tecla a tecla como «1,234.56» quedaba en 1,23.**
5. **Importar 40 líneas del banco** eran 10.100 px y tres toques por línea.
6. **El primer día decía «Todo al día»** a un negocio sin año, sin cuenta y sin categorías.
7. **Un extracto leído y sin confirmar** no se contaba en «Por revisar».
8. **Las pantallas preguntaban a la base una vez por fila.** Con un negocio grande, «Líneas del banco» eran miles de consultas.

## Reglas que se añaden

- **Una fila por papel** (68 px): qué es, cuánto y una acción. El resto, al abrirlo.
- **Un botón no se apaga sin decirlo.** Si falta algo, se puede pulsar y lleva a lo que falta.
- **Al terminar uno, el siguiente**, con «2 de 4» a la vista.
- **«Todos» solo confirma lo seguro**, y lo dice con su número.
- **Lo que se deshace no pregunta antes**; lo que no se deshace, sí.
- **Lo escrito no se pierde**: ni al recargar, ni sin conexión, ni al caducar la sesión. Al salir se borra.
- **Un importe se lee como lo escribe la gente**, con punto o coma. Si admite dos lecturas, se pregunta.
- **Quien solo mira no ve botones que no puede usar.**
- **Las listas largas llevan buscador** y enseñan primero lo último.

## Medidas

| Pantalla | Antes | Después |
|---|---|---|
| Un papel en «Subir» | 298 px | 68 px |
| Cuatro fotos en «Subir» | 1.978 px, 16 acciones | 844 px, 7 acciones |
| Escribir un ticket a mano | 10 pasos | 5 pasos |
| Importar 40 líneas del banco | 10.100 px, 3 toques por línea | 960 px, 1 toque |
| Compras con 400 facturas, móvil | 34.861 px | 5.307 px |
| Documentos, ordenador | 29.099 px | 3.709 px |
| «Líneas del banco», consultas con 150 pendientes | 19.112 | 20 |

Las consultas se midieron con la base de pruebas; el tope de cada pantalla está en `tests/performance/screens/queries.test.ts`.

## Sin comprobar

Un teléfono de verdad, Safari, un lector de pantalla y PostgreSQL a distancia.
