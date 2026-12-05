#!/usr/bin/env python3
"""Publish evidence about the verified new native runs, never host paths/binaries."""
import argparse
import hashlib
import json
from pathlib import Path
import re

P=Path(__file__).resolve().parents[1]/"public/data/research"
ENG="https://www.ve2dbe.com/download/rmw1168eng.zip"
CORE="https://www.ve2dbe.com/download/rmwcore.zip"
MICROSOFT="https://catalog.s.download.windowsupdate.com/msdownload/update/software/dflt/2008/04/windowsxp-kb936929-sp3-x86-enu_c81472f7eeea2eca421e116cd4c03e2300ebfde4.exe"
EXPECTED={
    "xp.exe":"62e524a552db9f6fd22d469010ea4d7e28ee06fa615a1c34362129f808916654",
    "rmwcore.zip":"f8df0d79310828d167aa8aca330818b16d74a59e4e973b255b0c73ab7cc0ccd7",
    "rmw1168eng.zip":"c68d5cf13facb9774db75528cdb5e4b422fefb474f4a87516da5d784c6220493",
}


def sha(path):
    fp=hashlib.sha256()
    with path.open("rb") as f:
        for data in iter(lambda:f.read(1024*1024),b""):fp.update(data)
    return fp.hexdigest()


def main(temp):
    work=temp/"compat/RoofStudy/drive_c/RoofLab"
    for fn,value in EXPECTED.items(): assert sha(temp/fn)==value
    og=P/"native/G1_DL.png"
    rpt=work/"out/ANT_VERIFIED_DL.png"
    assert og.read_bytes()==rpt.read_bytes()
    rpt_log=rpt.with_suffix(".log").read_text()
    assert all(x in rpt_log for x in ("COMPUTE_COV","SAVE_PIC","END"))
    trace=temp/"antenna_verified_trace.log"
    excerpt=[]
    good=False
    with trace.open(errors="replace") as f:
        for line in f:
            if "roof_sector.ant" in line.lower() and "unix " not in line and (
                    "CreateFileW" in line or "found 1 files" in line):
                excerpt.append(line.strip())
            if "get_nt_and_unix_names" in line and "roof_sector.ant" in line.lower() and "-> ret 0" in line:
                # Preserve the Win32 path and status without the host workspace path.
                excerpt.append(line.split(' unix "',1)[0].strip()+" unix <isolated path omitted>")
                good=True
    assert good and any("GENERIC_READ" in line for line in excerpt)
    (P/"native/antenna_audit_excerpt.txt").write_text(
        "Wine +file diagnostics, owned RoofStudy isolated bottle only; host path omitted.\n"+
        "\n".join(excerpt)+"\n\nIndependent repeat native log:\n"+rpt_log+
        f"\nExit: 0. Repeat PNG byte-identical to native/G1_DL.png; SHA256 {sha(og)}\n")
    d={"solver":"Radio Mobile 11.6.8","copyright":"Roger Coudé VE2DBE; official freeware",
       "officialDownloadPage":"https://www.ve2dbe.com/download/download.html",
       "software":[{"url":u,"sha256":EXPECTED[n]} for u,n in [(ENG,"rmw1168eng.zip"),
                                                             (CORE,"rmwcore.zip"),(MICROSOFT,"xp.exe")]],
       "solverBinarySha256":sha(work/"rmweng.exe"),
       "runtime":"MSVBVM60.DLL extracted app-locally from official Microsoft XP SP3 package; no system install.",
       "runtimeHashReference":"Winetricks helper_winxpsp3 published official package SHA-256; recipe read only.",
       "publication":"Only solver outputs, inputs, logs and code. No proprietary executable, OS package or DLL.",
       "platform":"macOS / dedicated CrossOver bottle RoofStudy; no user bottle changes.",
       "batchSpec":"http://www.g3tvu.co.uk/RM_Batch_Files.htm",
       "batchAntennaSpec":"https://radiomobile.pe1mew.nl/?The_program___File_formats___Batchfile.txt",
       "osmAttribution":"© OpenStreetMap contributors; ODbL 1.0; https://www.openstreetmap.org/copyright",
       "terrain":{"source":"NASA/JPL SRTM 1 arc-second, N47E039; AWS Terrain Tiles Skadi mirror",
                  "download":"https://s3.amazonaws.com/elevation-tiles-prod/skadi/N47/N47E039.hgt.gz",
                  "uncompressedSha256":json.loads((P/"inputs.json").read_text())["dem"]["sha256"]},
       "rejectedAttempts":[
           {"reason":"Prior temporary executable/runtime files had expired; bootstrap assertion exited 1.","usedInResults":False},
           {"reason":"Copy of prior expired bottle was not registered; isolated Wine exited 1.","usedInResults":False},
           {"reason":"Initial absolute antenna path was prepended by Radio Mobile with its own subfolder; batch exit 0 did not prove antenna applied. All preliminary masks rejected and every source job recomputed with bare antenna filename.","usedInResults":False}],
       "antennaAudit":{"nativeRepeatByteIdentical":True,"verifiedSuccessfulFileOpen":True,
                       "solverExitCode":0,"excerpt":"native/antenna_audit_excerpt.txt","repeatedMaskSha256":sha(og)},
       "nativeJobCount":12,"nativeSourceChecksums":"manifest.sha256.json",
       "commands":"native/command_G1.txt etc.; placeholders refer to local executable and approved isolated bottle path."}
    (P/"provenance.json").write_text(json.dumps(d,ensure_ascii=False,indent=2)+"\n")


if __name__=="__main__":
    a=argparse.ArgumentParser(description=__doc__);a.add_argument("isolated_temp",type=Path);main(a.parse_args().isolated_temp)
