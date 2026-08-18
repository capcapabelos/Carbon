"""Cierre de sesión de pytest — el veredicto es el de la SUITE, no el del apagado.

POR QUÉ EXISTE
--------------
La suite pasa entera (227) y aun así el proceso salía con 134 (SIGABRT):

    227 passed, 18 warnings in 16.73s
    terminate called without an active exception
    Aborted (core dumped)

No es un test rojo. Es `std::terminate` de C++ al destruir un `std::thread` que
seguía siendo joinable, y llega POR DISEÑO: `DuckPool._run_leased` lanza cada
query en un hilo `duck-query` daemon; si excede el timeout le manda `interrupt()`
al cursor y, si NI ASÍ responde, `_abandonar()` **suelta el cursor a propósito** y
lo deja correr — está en el log del propio motor: «la query NO respondió al
interrupt en %.1fs — cursor retenido (%d/%d slots perdidos)». Ese hilo no se puede
matar desde Python: está dentro de DuckDB. `test_timeout.py` ejercita ese camino a
propósito, así que termina la sesión con un hilo huérfano garantizado, y al
apagarse el intérprete su estado nativo revienta.

Dejarlo así hacía que el job fuese ROJO con 227 tests verdes, que es la peor clase
de rojo: el que enseña a ignorar el CI.

QUÉ NO TAPA
-----------
`pytest_sessionfinish` corre DESPUÉS de todos los tests y recibe el `exitstatus`
que pytest ya ha calculado, así que se propaga el veredicto real: un test que
falle, un error de colección o un crash DURANTE la suite siguen saliendo rojos.
Lo único que se evita es que el apagado del intérprete reescriba un resultado ya
decidido.
"""

import os
import sys


def pytest_sessionfinish(session, exitstatus):  # noqa: ARG001
    # `os._exit` no vacía los buffers — hay que hacerlo a mano o se pierde el
    # resumen de pytest, que es justo lo que queremos conservar.
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(int(exitstatus))
