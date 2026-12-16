# Repo público; los datos de ubicación reales nunca llegan a GitHub

El repo `fow` es público en GitHub, pero el Historial real del usuario revela dónde vive, dónde trabaja y su rutina. Es una restricción crítica: los datos reales (exports de Takeout, `Timeline.json`, la base de datos) nunca se commitean y quedan excluidos por `.gitignore`. Todos los tests y fixtures usan datos ficticios generados a propósito, nunca recortes ni versiones "anonimizadas" del historial real, porque unos pocos Puntos alcanzan para reidentificar a una persona.
