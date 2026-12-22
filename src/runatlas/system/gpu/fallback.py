"""Hosts with no supported sampler, including macOS. Never launch an external program."""


def query_gpus(fields):
    return []


def sample():
    return {}


def available():
    return False
