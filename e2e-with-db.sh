#!/bin/sh
# Die Datenbank läuft in UTC (wie die Tests) – sonst weichen Zeiten um eine Stunde ab.
# Startet MySQL 8 nur für die Ablauf-Tests (Port 3308, Socket /run/mysqld/mysql8.sock), führt den Befehl aus und beendet MySQL wieder.
DATADIR=/var/lib/mysql-e2e; SOCK=/run/mysqld/mysql8.sock
mkdir -p /run/mysqld && chown mysql:mysql /run/mysqld
if [ ! -d "$DATADIR/mysql" ]; then rm -rf "$DATADIR"; mkdir -p "$DATADIR" && chown mysql:mysql "$DATADIR" && mysqld --initialize-insecure --user=mysql --datadir="$DATADIR" > /tmp/mysql-init.log 2>&1; fi
TZ=UTC mysqld --default-time-zone=+00:00 --user=mysql --datadir="$DATADIR" --port=3308 --socket="$SOCK" --mysqlx=OFF --bind-address=127.0.0.1 --pid-file=/run/mysqld/mysql8.pid --log-error=/tmp/mysql8.err --default-authentication-plugin=mysql_native_password > /tmp/mysql8.out 2>&1 &
for i in $(seq 1 90); do mysql --socket="$SOCK" -uroot -e "select 1" > /dev/null 2>&1 && break; sleep 1; done
mysql --socket="$SOCK" -uroot -e "CREATE USER IF NOT EXISTS 'flux'@'%' IDENTIFIED WITH mysql_native_password BY 'flux'; GRANT ALL ON *.* TO 'flux'@'%'; CREATE USER IF NOT EXISTS 'flux'@'localhost' IDENTIFIED WITH mysql_native_password BY 'flux'; GRANT ALL ON *.* TO 'flux'@'localhost'; FLUSH PRIVILEGES;" || echo "db=FEHLER beim Anlegen des Test-Benutzers"
"$@"; code=$?
mysqladmin --socket="$SOCK" -uroot shutdown > /dev/null 2>&1; echo "db=beendet"
exit $code
