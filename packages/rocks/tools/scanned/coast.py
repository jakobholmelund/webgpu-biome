# The rocks of the coast and the hills: chalk, limestone and slate. Made with what bake.py has.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/coast.py -- all
#
# A sheet's name must not be one of another group's: their pictures lie in one folder.

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake import *

#: sheet: (side in dots, [(thing, source, x, y, w, h in shares of the sheet, triangles by level, how far the first may lie from the scan (m), map)])
SHEETS = {
}

if __name__ == "__main__": run(SHEETS, "coast.json")
