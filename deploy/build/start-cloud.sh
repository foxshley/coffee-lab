#!/bin/sh
set -eu

bin/coffee_lab eval 'CoffeeLab.Release.migrate()'
exec bin/coffee_lab start
