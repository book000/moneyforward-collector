#!/bin/sh

while :
do
  node dist/main.js || true

  echo "Waiting 1 hour before restarting..."
  sleep 3600
done