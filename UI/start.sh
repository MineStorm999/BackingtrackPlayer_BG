#!/bin/sh
# BrassGazz Show/Song Creator — start the webserver
cd "$(dirname "$0")"
exec node server.js
