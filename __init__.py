"""Use the source package when running from the parent repo without pip install."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys

# Load under the public name so the SDK and CLI share the same active run.
_root = Path(__file__).resolve().parent
_source = _root / "src" / "runatlas"
_spec = spec_from_file_location(
    __name__, _source / "__init__.py",
    submodule_search_locations=[str(_source), str(_root)],  # Keep runatlas.tests importable.
)
_package = module_from_spec(_spec)
sys.modules[__name__] = _package
_spec.loader.exec_module(_package)
