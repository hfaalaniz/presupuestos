// Ítems con que se carga un catálogo vacío. Sin precios: los completa el usuario en Catálogo.
// LoRa Bombas: en el orden del formulario «Presupuesto LoRa Bombas» (rtx_lora). Trapezoide: los de
// trapezoide.js, en su orden. No reordenar.
const LORA = 'LoRa Bombas', TRAP = 'Trapezoide';
const it = (producto, seccion, d, x, u) => ({ producto, seccion, d, x, u, p: '' });

export const CATALOGO_BASE = [
  it(LORA, 'Equipos', 'Nodo de campo LoRa', 'Controlador microprocesado de 32 bits y doble núcleo, radio LoRa 920 MHz de 1 W, entradas para hasta 3 bombas y 8 presiones, fuente 24 V y gabinete', 'u'),
  it(LORA, 'Equipos', 'Central LoRa USB', 'Controlador microprocesado de 32 bits y doble núcleo, radio LoRa 920 MHz y conexión USB a la PC', 'u'),
  it(LORA, 'Equipos', 'Antena 920 MHz con cable coaxial y descargador', 'Una por nodo y una para la central', 'u'),
  it(LORA, 'Equipos', 'Mástil o torre para antena', 'Altura según el estudio del enlace', 'u'),
  it(LORA, 'Equipos', 'Transmisor de presión 4–20 mA', 'Succión e impulsión, general o por bomba', 'u'),
  it(LORA, 'Equipos', 'Sensor de corriente', 'Uno por bomba', 'u'),
  it(LORA, 'Equipos', 'Medidor de energía trifásico Modbus', 'Tensión, corriente y energía de cada bomba', 'u'),
  it(LORA, 'Equipos', 'Actuador de llave de paso 24 V', 'Mando y realimentación de posición 0–100 %', 'u'),
  it(LORA, 'Equipos', 'Tablero de potencia y mando por bomba', 'Guardamotor, contactor, arranque suave con bypass, relé térmico, pulsadores y selector', 'u'),
  it(LORA, 'Equipos', 'Puesta a tierra y protección contra sobretensiones', 'Jabalina, cable de 16 mm² y descargador por tablero', 'u'),
  it(LORA, 'Software', 'Licencia LoRa Bombas por PC', 'Mapa, bombas y presiones, telemetría, usuarios, cuentas con roles y alarmas por mail y Telegram', 'PC'),
  it(LORA, 'Servicios', 'Estudio de enlace de radio', 'Perfil del terreno, zona de Fresnel y altura de antenas', 'enlace'),
  it(LORA, 'Servicios', 'Instalación y montaje de nodo', 'Montaje en tablero, antena, cableado de sensores y borneras', 'nodo'),
  it(LORA, 'Servicios', 'Instalación de central y software', 'Central, antena y programa en la PC del cliente', 'u'),
  it(LORA, 'Servicios', 'Configuración y puesta en marcha', 'Clave de radio cifrada, falla segura, límites de presión y alarmas', 'nodo'),
  it(LORA, 'Servicios', 'Capacitación de operadores', 'Uso del mapa, mando de bombas, alarmas y registros', 'h'),
  it(LORA, 'Servicios', 'Traslado y viáticos', '', 'km'),
  it(LORA, 'Servicios', 'Soporte técnico mensual', 'Asistencia remota y actualizaciones del software', 'mes'),
  it(TRAP, 'Software', 'Licencia de Trapezoide para 9 ejes', '', 'global'),
  it(TRAP, 'Equipos', 'Placa de control con PIC18F4550 y RS-485: PCB, componentes y montaje', '', 'global'),
  it(TRAP, 'Equipos', 'Elementos de mando: 9 palancas de jog, 9 pulsadores con retención, encoder y señalización', '', 'global'),
  it(TRAP, 'Equipos', 'Gabinete de consola, fuente de alimentación, borneras y cableado interno', '', 'global'),
  it(TRAP, 'Equipos', 'Materiales de red RS-485: cable apantallado, conectores y terminaciones', '', 'global'),
  it(TRAP, 'Servicios', 'Diseño electrónico y firmware de la consola con Modbus RTU', '', 'h'),
  it(TRAP, 'Servicios', 'Integración de Trapezoide: 9 ejes, modo manual y modo automático', '', 'h'),
  it(TRAP, 'Servicios', 'Ensayo en banco antes de la entrega', '', 'h'),
  it(TRAP, 'Servicios', 'Parametrización de variadores y puesta en marcha en planta', '', 'h'),
  it(TRAP, 'Servicios', 'Documentación y capacitación de operadores', '', 'h'),
];
