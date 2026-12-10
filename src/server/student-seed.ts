import type { DatabaseSync } from 'node:sqlite';

interface StudentSeedRow {
  fullName: string;
  admissionNumber: string;
  className: string;
  fatherName: string;
  phone: string;
}

// Authoritative KGN Academy student master roster (212 students across Nursery through Class 5)
const RAW_ROSTER_TUPLES: Array<[string, string, string, string, string]> = [
  ['AALIYA KHATUN', '119', 'LKG', 'NAJRUDDIN ANSARI', '7070583280'],
  ['AALIYA PRAWEEN', '73', 'LKG', 'TAJUDDIN ANSARI', '7488794688'],
  ['AARIF RAZA', '114', 'UKG', 'EADU ANSARI', '7667786799'],
  ['AASIYA PRAWEEN', '154', 'Nursery', 'SARAFUL ANSARI', ''],
  ['ABDUL BASIT RAZA', '2', 'LKG', 'MD WASIM AKRAM', '6203033902'],
  ['ABHINANDAN KUMAR', '134', 'Nursery', 'LALAN RAM', '7462855826'],
  ['ABULESH ANSARI', '65', 'LKG', 'KAUSAR ANSARI', '7703804323'],
  ['AFIFA PRAWEEN', '169', 'Nursery', 'SADRE ALAM', '6205407600'],
  ['AFREEN KHATUN', '72', 'LKG', 'NAWAB ANSARI', '9955486730'],
  ['AFREEN PRAWEEN', '189', 'UKG', 'RAEES KOUSAR', '6207439836'],
  ['AFROJ ALAM', '146', 'Nursery', 'EADU AMSARI', '7667786799'],
  ['AFROZ ANSARI', '106', 'Class 1', 'SADRE ALAM ANSARI', '9195698191'],
  ['AHMAD RAZA', '5', 'Class 2', 'OSTAJ ANSARI', ''],
  ['AJMERI KHATOON', '35', 'Class 4', 'KUTBUDDIN ANSARI', '9341724718'],
  ['AKASH BHUIYA', '179', 'LKG', 'DHARMENDRA BHUIYA', '7645076724'],
  ['ALFAJ ALAM', '30', 'Class 2', 'SAIMUL ANSARI', '9942521149'],
  ['ALFIYA NAAZ', '78', 'LKG', 'MD SAIF RAZA', '7717744501'],
  ['ALI RAZA', '206', 'Nursery', 'TAKIM ANSARI', '9835618275'],
  ['ALSHIFA KHATUN', '17', 'Class 5', 'MOKARRAM ANSARI', '7070368013'],
  ['ALTAF ANSARI', '193', 'Nursery', 'MUHAB ANSARI', '7004206894'],
  ['ALTAMSH ANSARI', '6', 'LKG', 'MASROOF ANSARI', '6360712351'],
  ['AMAN RAZA', '217', 'Nursery', 'DILKASH ANSARI', '7488064248'],
  ['AMAN RAZA', '74', 'LKG', 'NASIM ANSARI', '9608117840'],
  ['AMBIYA KAHTUN', '201', 'LKG', 'JAMIL AKHTAR', '77100802040'],
  ['AMRIN KHATUN', '214', 'Class 3', 'HABIB ANSARI', '8409869926'],
  ['ANIS ANSARI', '21', 'Class 5', 'LATE JAMRUDIN ANSARI', '9693580421'],
  ['ANISHA KHATUN', '180', 'LKG', 'TABREJ ANSARI', '9970179625'],
  ['APHSARA KHATUN', '209', 'Nursery', 'HASMULLA ANSARI', '7061451342'],
  ['AQIB ANSARI', '196', 'Nursery', 'MAHTAB ALAM', '7061746175'],
  ['ARSHAD RAZA', '129', 'Nursery', 'MATLUB ANSARI', '6207021462'],
  ['ASHAD ANSARI', '213', 'Nursery', 'KALIMULLAH ANSARI', '9835311506'],
  ['ASHRIN KHATUN', '190', 'UKG', 'RAEES KAUSAR', '6207439836'],
  ['ASIF ANSARI', '12', 'Class 4', 'SAIMUL ANSARI', '7765927820'],
  ['ASIYA PRAWEEN', '128', 'Nursery', 'MAHTAB ANSARI', '9523987918'],
  ['ASMA KHATUN', '54', 'UKG', 'IMAMUL ANSARI', '9931624740'],
  ['ASMAD ANSARI', '108', 'Class 1', 'IMAMUL ANSARI', ''],
  ['ASMINA KHATUN', '157', 'Class 1', 'IMTEYAZ ANSARI', '9123242802'],
  ['ATIF RAZA', '141', 'Nursery', 'SABIR ANSARI', '7701856858'],
  ['AYAN RAZA', '46', 'UKG', 'MUMTAJ ANSARI', '9794810277'],
  ['BELAL ANSARI', '133', 'Nursery', 'ASIR MOHAMMAD ANSARI', '7676898086'],
  ['CHAND RAZA', 'TEMP-1', 'Class 1', '', ''],
  ['DANIS RAZA', '145', 'Nursery', 'NEJABUL ANSARI', '9430788010'],
  ['DILSHAD ANSARI', '160', 'Class 2', 'ASHIK ANSARI', '8871621875'],
  ['DILSHAN RAZA', '10', 'Class 3', 'SHABBIR ANSARI', '6201742512'],
  ['DURGA KUMARI', '204', 'UKG', 'JAWAHIR BHUIYA', '7643986580'],
  ['EHSAN ASNARI', '107', 'Class 1', 'SHAMIM ANSARI', '9755159150'],
  ['ESRAT NAJ', '38', 'LKG', 'RAJAB ALI', '7012852137'],
  ['FAKHRE ALAM', '52', 'UKG', 'MOBIN ANSARI', '7488816822'],
  ['FARHAN AKHATAR', '120', 'LKG', 'MUNASIR ANSARI', '9818725308'],
  ['FARHAN ANSARI', '69', 'LKG', 'RIZWAN ANSARI', '8340349266'],
  ['FARHAN ASARI', '207', 'Nursery', 'SHAMIM AMSARI', '6392666076'],
  ['FARJANA KHATUN', '182', 'LKG', 'MASUK ANSARI', '7488227940'],
  ['GAFRAN ANSARI', '184', 'LKG', 'INTIJAR ANSARI', '7761062422'],
  ['GOUSHIYA KHATUN', '20', 'Class 5', 'Nawab Ansari', '9955486730'],
  ['GOUSHIYA NOORI', '82', 'Nursery', 'SARFUL ANSARI', ''],
  ['GOUSHUYA KAHTUN', '153', 'UKG', 'SARAFAT ANSARI', '7004978518'],
  ['GULAM GAUS', '58', 'UKG', 'GOLDEN ANSARI', ''],
  ['GULNAZ KHATUN', '90', 'LKG', 'GOLDEN ANSARI', ''],
  ['HALIMA KHATUN', '101', 'Class 1', 'MUMTAJ ANSARI', '9334703208'],
  ['HALIMA KHATUN', '83', 'LKG', 'SAMSER ANSARI', '7070372857'],
  ['HAMJALA RAZA', '68', 'LKG', 'MD SAFIK ANSARI', '7061239012'],
  ['HASIM RAZA ANSARI', '51', 'UKG', 'MD MONIF ANSARI', '9305621691'],
  ['HASNAT RAZA', '166', 'Nursery', 'NURSHID ANSARI', ''],
  ['HINA ANJUM', '57', 'UKG', 'SAIDUL ANSARI', ''],
  ['HINA PRAWEN', '91', 'Nursery', 'TARIF HUSSAIN', '7411404655'],
  ['IMROZ ANSARI', '97', 'Class 2', 'AKLIM ANSARI', ''],
  ['INTAF ANSARI', '96', 'UKG', 'MUHAB ANSARI', '7004206894'],
  ['IQBAL ANSARI', '40', 'Class 1', 'MAJID ANSARI', '9931623740'],
  ['IRFAN ANSARI', '170', 'Nursery', 'MOJAHID ANSARI', '7104675347'],
  ['IRSHAD ANSARI', '178', 'LKG', 'ASIK ANSARI', '8871621875'],
  ['IRSHAD ANSARI', '7', 'Class 4', 'BADRUDDIN ANSARI', '9348410346'],
  ['ISRAR ANSARI', 'TEMP-2', 'Class 1', '', ''],
  ['JAINAB PRAWEEN', '86', 'LKG', 'RAJIULLAH ANSARI', '9693071155'],
  ['JASMIN KHATUN', '39', 'UKG', 'TAJMUDDIN ANSARI', '7488794688'],
  ['JINNAT PRAWEEN', '13', 'UKG', 'MD FAIZ ANSARI', '9905326529'],
  ['JUNAID RAZA', '165', 'Nursery', 'GUMBAD ANSARI', ''],
  ['KAASIR ANSARI', '152', 'Nursery', 'FAIJULLAH ANSARI', '9346532613'],
  ['KASHID RAZA', '124', 'Nursery', 'MAKSUD ANSARI', '6299102351'],
  ['KASHIF RAZA', '88', 'LKG', 'MD MONIF NASARI', '9302156691'],
  ['KASHIF RAZA', '33', 'Class 1', 'SADDAM ANSARI', '6204378751'],
  ['KHADIJA KHATUN', '49', 'UKG', 'ISMAIL ANSARI', '7739112854'],
  ['KHAIRUN KHATUN', '31', 'LKG', 'ISMIAL ANSARI', '7739112854'],
  ['KHUSNUMA KHATUN', '102', 'Class 1', 'MUSTAK ANSARI', '6200350780'],
  ['LADLE HASAN', '195', 'Nursery', 'SAIDULLAH ANSARI', '8235417394'],
  ['LADLE HASAN', '63', 'Class 1', 'MANSUR ANSARI', '9629819252'],
  ['LALO KHATUN', '27', 'Class 2', 'HASIB ANSARI', '8340676895'],
  ['MAHENOOR', '1', 'LKG', 'SADRE ALAM', '9304939670'],
  ['MAHINOOR', '80', 'LKG', 'SAIMUL ANSARI', ''],
  ['MAHMUD RAZA', '131', 'UKG', 'JAHID ANSARI', '9523371905'],
  ['MD ADNAN ALAM', '202', 'Nursery', 'SAIMUL ANSARI', ''],
  ['MD ALI RAZA', '215', 'Nursery', 'AMANAT ANSARI', '6205778628'],
  ['MD ALISHAN', '3', 'LKG', 'HAIDAR ANSARI', ''],
  ['MD FAIZAN RAZA', '167', 'Nursery', 'MASUK ANSARI', '7488227940'],
  ['MD GULAM MUSTAFA', '84', 'LKG', 'IJRAIL ANSARI', '9241185892'],
  ['MD HASSAN RAZA', '174', 'Nursery', 'MD RIZWAN ANSARI', '7340349266'],
  ['MD NABUAT ANSARI', '53', 'UKG', 'JAMIL AKHTAR ANSARI', '7700802040'],
  ['MD SHAHID RAZA', '62', 'LKG', 'MAJHAR HUSSAIN', '9109432513'],
  ['MD SIBTAIN RAZA', '212', 'UKG', 'MD SAUD ALAM', '7903557781'],
  ['MD TAHSIN RAZA', '99', 'LKG', 'MD SALAMAT ANSARI', '683317783'],
  ['MOHAMMAD ALI', '218', 'Nursery', 'ASLAM ANSARI', '6899435140'],
  ['MOHAMMAD ALI', '9', 'Class 2', 'SHABE ALAM ANSARI', ''],
  ['MOHAMMAD RAZA', '70', 'LKG', 'IMRAN ANSARI', '6204480470'],
  ['MOHAMMED HUSSAIN', '158', 'Class 2', 'MUSLIM ANSARI', '9508560031'],
  ['MUNNI KHATUN', '37', 'Class 1', 'FIROZ ANSARI', '9229319922'],
  ['MUSKAN ANSARI', '98', 'Class 1', 'WARISH ANSARI', '6207078617'],
  ['MUSKAN KHATUN', '198', 'Nursery', 'MUSTAK ANSARI', '6200350780'],
  ['NAGMA KHATUN', '11', 'Class 4', 'ATIM ANSARI', '8252667481'],
  ['NAJIYA KHATUN', '191', 'LKG', 'SABIR ANSARI', ''],
  ['NARGISH KHATUN', '205', 'Class 3', 'ABDUL ANSARI', '7765094011'],
  ['NASIHA PRAWEEN', '85', 'LKG', 'IJRAIL ANSARI', '9241185892'],
  ['NAUSHAD ANSARI', '138', 'Nursery', 'SHABIR ANSARI', '8210552159'],
  ['NAVINA PRAWEEN', '140', 'Nursery', 'NAUSHAD ANSARI', '7627604256'],
  ['NAWAJISH ANSARI', '103', 'Class 1', 'SABIR ANSARI', '8210552159'],
  ['NAWAZ RAZA', '136', 'Nursery', 'MD SAMFARZ ANSARI', '7061463359'],
  ['NAZIA KHATUN', '112', 'UKG', 'SHABBIR ANSARI', '8210552159'],
  ['NEHA NAAZ', '150', 'Nursery', 'MD MURSHID ANSARI', '9102295072'],
  ['NEHA NISHA', '14', 'Class 4', 'MOBIN ANSARI', '7488816822'],
  ['NEJAT ANSARI', '71', 'LKG', 'FAIZAN ANSARI', '6204670489'],
  ['NISRAT KHATUN', '66', 'LKG', 'AIBUL ANSARI', '9065777923'],
  ['NOOR APSHA', '89', 'LKG', 'TOUFIQUE ANSARI', ''],
  ['NOOR MOHAMMAD ANSARI', '151', 'Nursery', 'MD MURSHID ANSARI', '9102295072'],
  ['NOOR SABBA', '81', 'LKG', 'MD SHABE ALAM', '6360709997'],
  ['NOORI FATMA', '100', 'Class 1', 'MANSUR ANSARI', '9629819252'],
  ['NUJHAT FATMA', '42', 'UKG', 'AHSAN ANSARI', '6301413860'],
  ['NUMAN RAZA', '48', 'UKG', 'SAMIULLAH ANSARI', ''],
  ['NURAISHA KAHTUN', '32', 'Class 1', 'MAJBUL ANSARI', '7667368678'],
  ['NURE ALAM', '92', 'Nursery', 'TARIF HUSSAIN', '7411404655'],
  ['NURE ALI ANSARI', '216', 'Nursery', 'AMANAT ANSARI', '6205775628'],
  ['NURI SABA', '183', 'LKG', 'KHUSHBUDIN ANSARI', ''],
  ['NUSRAT KHATUN', '104', 'Class 1', 'SAIDUL ANSARI', '8292062285'],
  ['OMAIRA KHATUN', '93', 'Nursery', 'FAIZAN ANSARI', ''],
  ['PYARE ALI', '192', 'Nursery', 'MANSUR ANSARI', ''],
  ['QAMAR RAZA', '87', 'LKG', 'ALTAF ANSARI', ''],
  ['RABIYA KHATUN', '59', 'UKG', 'NAJRUDDIN ANSARI', '7070583280'],
  ['RAJIYA KHATUN', '23', 'Class 2', 'NAJRUDDIN ANSARI', '7070583280'],
  ['RAZIYA KHATUN', '116', 'UKG', 'JAMRUDDDIN ANSARI', '9693580421'],
  ['REHANA KHATUN', '186', 'UKG', 'MASUK ANSARI', '7488227940'],
  ['RESHMA KHATUN', '61', 'Class 3', 'MAJHAR HUSSAIN', '919732513'],
  ['RIFAT KHATUN', '142', 'Nursery', 'OSTAJ ANSARI', ''],
  ['RIFAT PRAWEEN', '200', 'Nursery', 'SARWAR ANSARI', '6206817986'],
  ['RIHAN RAZA', '139', 'Nursery', 'MD NAUSHAD ANSARI', ''],
  ['RIZWI FATMA', '24', 'Class 3', 'TABREJ ANSARI', '6202939468'],
  ['ROHIT BHUIYA', '163', 'LKG', 'PARMESH BHUIYA', '7294973060'],
  ['ROKSAR KHATUN', '126', 'Class 1', 'EIDU ANSARI', '7667786799'],
  ['ROSHAN PRAWEEN', '110', 'Nursery', 'KHURSHID ANSARI', '7761050020'],
  ['ROUSHANI KHATUN', '36', 'Class 3', 'MUNIR ANSARI', '8305690740'],
  ['RUHANI KHATUN', '211', 'Nursery', 'SHAHID ANSARI', '8340625573'],
  ['RUKAIYA PRAWEEN', '123', 'LKG', 'SARWAR ANSARI', '6206817986'],
  ['RUKSAR KHATUN', '172', 'Nursery', 'MOJASSAM ANSARI', '7257838446'],
  ['RUKSAR KHATUN', '55', 'UKG', 'JAMIL AKHTAR', '7700802040'],
  ['RUPESH KUMAR THAKUR', '8', 'Class 4', 'KRISHNA THAKUR', '6299133704'],
  ['SABANA KHATUN', '111', 'UKG', 'AYUB ANSARI', '6207699349'],
  ['SABANA KHATUN', '199', 'Nursery', 'NOOR MOHAMMAD ANSARI', '6383185532'],
  ['SABBU KHATUN', '76', 'LKG', 'JAHID ANSARI', '8103566249'],
  ['SABBU NOORI', 'TEMP-3', 'LKG', 'NAJRUDDIN ANSARI', ''],
  ['SABEHA BANO', '203', 'UKG', 'SHAMIM ANSARI', '9693655075'],
  ['SABIHA KHATUN', '173', 'Nursery', 'MD EJAJ ANSARI', '8800974675'],
  ['SABINA KHATUN', '122', 'Nursery', 'FAIJULLAH ANSARI', '9346532613'],
  ['SABNAM KHATUN', '19', 'Class 5', 'NURUL HAQUE ANSARI', '6202621680'],
  ['SADAF NOORI', '18', 'Class 5', 'NURULHAQUE ANARI', '6202311706'],
  ['SAGUFTA PRAWEEN', '197', 'LKG', 'SAMSUL ANSARI', '7759989899'],
  ['SAHANA KHATUN', '127', 'Nursery', 'SHAMIM ANSARI', '9693655070'],
  ['SAHIL ANSARI', '56', 'UKG', 'HAIDAR ANSARI', ''],
  ['SAHJAD RAZA', '109', 'Nursery', 'SADAKAT ANSARI', '9905425400'],
  ['SAIBA KHATUN', '67', 'Class 1', 'SHAUKAT ANSARI', '9352863589'],
  ['SAIF ALI', '130', 'Nursery', 'SAFIK ANSARI', '9229050576'],
  ['SAIRA BANO', '60', 'UKG', 'SHAMIM ANSARI', '9693655074'],
  ['SAJAN BANO', '45', 'Class 1', 'MANSUR ANSARI', '8973113211'],
  ['SAJID RAZA', '149', 'Nursery', 'SARWAR ANSARI', '6206817986'],
  ['SAJINA PRAWEEN', '137', 'Nursery', 'SAFRARAJ ANSARI', '7061463359'],
  ['SAJIYA KHATUN', '95', 'Class 2', 'SAMSHER ANSARI', '6207398419'],
  ['SAKIB RAZA', '15', 'Class 5', 'SAMIR AMSARI', '8252206511'],
  ['SAKIB RAZA', '41', 'LKG', 'GUFRAN ANSARI', ''],
  ['SAKID ANSARI', '47', 'UKG', 'IBRUL ANSARI', '6371905157'],
  ['SAKINA KHATUN', '187', 'UKG', 'OSTAJ ANSARI', ''],
  ['SAKLAIN RAZA', '50', 'UKG', 'HABIBI ANSARI', '8340676895'],
  ['SAMINA KHATUN', '125', 'Nursery', 'NAJRUDDIN ANSARI', '7070583280'],
  ['SANA PRAWEEEN', '16', 'LKG', 'MD SAMEER ANSARI', '8639629662'],
  ['SANA PRAWEEN', '115', 'UKG', 'AKLIM ANSARI', '9717768831'],
  ['SANE RAZA ANSARI', '121', 'UKG', 'KARMAT ANSARI', '7250648401'],
  ['SANU ANSARI', '159', 'Class 2', 'SAMSHER ANSARI', '7070372857'],
  ['SARIYAM KHATOON', '194', 'UKG', '', ''],
  ['SARWARE ALAM', '176', 'Nursery', 'ASHIB ANSARI', '9523708164'],
  ['SAYDA KHATUN', '25', 'Class 3', 'LAL MOHAMMAD ANSARI', '9608795462'],
  ['SAYYAD SHAH ANSARI', '34', 'LKG', 'TAJ MOHAMMAD ANSARI', '6299450286'],
  ['SHAAAD RAZA', '147', 'Nursery', 'JISHAN ANSARI', '6207031037'],
  ['SHABNAM KHATUN', '188', 'UKG', 'ASHIK ANSARI', '8871621875'],
  ['SHAHBAN ANSARI', '148', 'Nursery', 'AJMER ANSARI', '6203744467'],
  ['SHAHNWAZ', '143', 'Nursery', 'MD SAJJAD ANSARI', '9304746156'],
  ['SHAMMA KHATOON', '43', 'UKG', 'MD IMRAN ANSRI', '6204480470'],
  ['SHIFA FATMA', '105', 'Class 1', 'MUSLIM ANSARI', '6207974996'],
  ['SHIVAM RAVI', '185', 'UKG', 'RAJESH KUMAR', '7367844075'],
  ['SOGRA KHATUN', '44', 'UKG', 'SHAHID RAZA', '8102389775'],
  ['SUHANI PRAWEEN', '210', 'UKG', 'SHAHID ANSARI', '8340625573'],
  ['SUNAINA KHATUN', '77', 'LKG', 'TAJMUDDIN ANSARI', '7488794688'],
  ['TABANA KHATUN', '64', 'UKG', 'NOOR MUHAMMAD ANSARI', ''],
  ['TABIS ANSARI', '28', 'Class 3', 'NUR MOHAMMAD ANSARI', '6383185532'],
  ['TAMEER RAZA', '144', 'Nursery', 'MUSTAK ANSARI', '6200350780'],
  ['TAMIM ANSARI', '177', 'Class 1', 'TOUFIQUE ANSARI', '9835357949'],
  ['TANBEER ANSARI', '155', 'Class 1', 'TABREJ ANSARI', '9970179625'],
  ['TAUSIF ANSARI', '113', 'UKG', 'MD ISRAT ANSARI', '6207699349'],
  ['TAYYAB ANSARI', '156', 'Class 1', 'MUSLIM ANSARI', '9508560031'],
  ['TBREJ ALAM', '208', 'Class 2', 'MOHIUDDIN ANSARI', '9334372724'],
  ['TOHFA NOORI', '75', 'LKG', 'JAHID ANSARI', '8103566249'],
  ['TOUSIN RAZA', '175', 'Nursery', 'TOUFIQ ANSARI', '9835357949'],
  ['TRANNUM KHATUN', '168', 'Nursery', 'IQBAL ANSARI', '9934592903'],
  ['TRANNUM KHATUN', '164', 'Nursery', 'NAJIR ANSARI', '7856853328'],
  ['UMAIR RAZA', '181', 'LKG', 'AURANGJEB ANSARI', ''],
  ['UMULKHAIRA FATMA', '79', 'LKG', 'SHABE ALAM', ''],
  ['WARIS RAZA', '132', 'UKG', 'ALIM ANSARI', '6207329653'],
  ['WASHIF RAZA', '4', 'LKG', 'SHAMIMA ANSARI', '9142772311'],
  ['ZISHAN RAZA', '118', 'LKG', 'SHAMSHER ALAM', '6207398419'],
];

const OFFICIAL_STUDENT_ROSTER: StudentSeedRow[] = RAW_ROSTER_TUPLES.map(
  ([fullName, admissionNumber, className, fatherName, phone]) => ({
    fullName,
    admissionNumber,
    className,
    fatherName,
    phone,
  })
);

function toSafeUsername(admissionNumber: string): string {
  const cleaned = admissionNumber.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `kgn${cleaned}`;
}

/**
 * Seeds the authoritative 212-student KGN Academy roster (Nursery through Class 5)
 * on clean database initialization or when upgrading an untouched v1 draft roster.
 * Accounts use PENDING_SETUP so login stays blocked until Admin sets each password.
 */
export function seedOfficialStudents(db: DatabaseSync): void {
  const seededV2 = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'students_roster_seeded_v2'`)
    .get() as { value: string } | undefined;

  if (seededV2?.value === '1') {
    return;
  }

  const studentCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM students`).get() as { cnt: number }).cnt;
  const seededV1 = db
    .prepare(`SELECT value FROM school_settings WHERE key = 'students_roster_seeded_v1'`)
    .get() as { value: string } | undefined;

  // Determine whether an untouched v1 draft seed can be safely replaced with the authoritative v2 roster
  let canReplaceUntouchedV1 = false;
  if (studentCount > 0) {
    if (seededV1?.value === '1') {
      const marksCnt = (db.prepare(`SELECT COUNT(*) AS cnt FROM marks`).get() as { cnt: number }).cnt;
      const resultsCnt = (db.prepare(`SELECT COUNT(*) AS cnt FROM results`).get() as { cnt: number }).cnt;
      const photosCnt = (db.prepare(`SELECT COUNT(*) AS cnt FROM student_photographs`).get() as { cnt: number }).cnt;
      const loginsCnt = (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM users u
             JOIN roles r ON r.id = u.role_id
             WHERE r.code = 'STUDENT' AND u.last_login_at IS NOT NULL`
          )
          .get() as { cnt: number }
      ).cnt;
      if (marksCnt === 0 && resultsCnt === 0 && photosCnt === 0 && loginsCnt === 0) {
        canReplaceUntouchedV1 = true;
      }
    }
    if (!canReplaceUntouchedV1) {
      return;
    }
  }

  const studentRole = db
    .prepare(`SELECT id FROM roles WHERE code = 'STUDENT'`)
    .get() as { id: number } | undefined;
  const currentSession = db
    .prepare(`SELECT id FROM academic_sessions ORDER BY is_current DESC, id DESC LIMIT 1`)
    .get() as { id: number } | undefined;

  if (!studentRole || !currentSession) {
    return;
  }

  const classRows = db.prepare(`SELECT id, name FROM classes`).all() as Array<{
    id: number;
    name: string;
  }>;
  const classMap = new Map(classRows.map((c) => [c.name.toLowerCase(), c.id]));

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (canReplaceUntouchedV1) {
      db.prepare(`DELETE FROM student_enrollments`).run();
      db.prepare(`DELETE FROM students`).run();
      db.prepare(`DELETE FROM users WHERE role_id = ?`).run(studentRole.id);
    }

    const checkAdm = db.prepare(`SELECT id FROM students WHERE lower(admission_number) = lower(?)`);
    const checkUser = db.prepare(`SELECT id FROM users WHERE lower(username) = lower(?)`);
    const insertUser = db.prepare(
      `INSERT INTO users (username, email, full_name, password_hash, role_id, is_active, must_change_password)
       VALUES (?, NULL, ?, 'PENDING_SETUP', ?, 1, 1)`
    );
    const insertStudent = db.prepare(
      `INSERT INTO students (
        student_code, user_id, full_name, admission_number, current_class_id,
        current_section_id, current_roll_number, guardian_name, guardian_phone, admission_date, status
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, '2026-04-01', 'ACTIVE')`
    );
    const insertEnrollment = db.prepare(
      `INSERT INTO student_enrollments (
        student_id, academic_session_id, class_id, section_id, roll_number, status
       ) VALUES (?, ?, ?, NULL, ?, 'ENROLLED')`
    );

    const rollByClass = new Map<number, number>();
    let codeSeq = 0;

    for (const row of OFFICIAL_STUDENT_ROSTER) {
      const classId = classMap.get(row.className.toLowerCase());
      if (!classId) continue;

      const username = toSafeUsername(row.admissionNumber);
      if (checkAdm.get(row.admissionNumber) || checkUser.get(username)) {
        continue;
      }

      const rollNumber = (rollByClass.get(classId) ?? 0) + 1;
      rollByClass.set(classId, rollNumber);

      codeSeq += 1;
      const studentCode = `STD-${String(codeSeq).padStart(3, '0')}`;

      const uRes = insertUser.run(username, row.fullName, studentRole.id);
      const userId = Number(uRes.lastInsertRowid);

      const sRes = insertStudent.run(
        studentCode,
        userId,
        row.fullName,
        row.admissionNumber,
        classId,
        rollNumber,
        row.fatherName,
        row.phone
      );
      const studentId = Number(sRes.lastInsertRowid);

      insertEnrollment.run(studentId, currentSession.id, classId, rollNumber);
    }

    db.prepare(
      `INSERT INTO school_settings (key, value)
       VALUES ('students_roster_seeded_v2', '1')
       ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')`
    ).run();

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}
